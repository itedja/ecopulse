// Forest views: a "before" and an "after" satellite photo of places with recent forest-loss alerts.
//
// Where the pictures come from
//   Copernicus Sentinel-2 (ESA / European Union), Level-2A true-colour images, read from the free
//   public copy on AWS through Element 84's Earth Search catalogue. No account or key is needed.
//   Licence: free, full and open; anyone who shows modified images must say
//   "Contains modified Copernicus Sentinel data [year]". We crop and resize, so that line goes on
//   every pair, with the year of each image.
//
// What a pair must pass before it is kept
//   1. The place is one of the strongest recent Global Forest Watch alert clusters (our own table).
//   2. Both images are almost cloud-free over the crop (the satellite's own cloud mask, under 3%).
//   3. The "before" image shows forest in the middle of the crop, and the "after" image shows a clear
//      drop in vegetation there (measured from the red and near-infrared bands, not guessed from
//      the picture). If the drop is not visible from space, the pair is not used.
// Nothing here says why the forest was cleared or whether it was allowed.
//
// Run with DRY_RUN=1 to write the pairs to ./forest-views-out for review instead of publishing.
import { mkdir, writeFile } from 'node:fs/promises';
import { fromUrl, type GeoTIFFImage } from 'geotiff';
import proj4 from 'proj4';
import sharp from 'sharp';
import { isMain } from './lib/main.ts';
import { fetchRetry } from './lib/http.ts';
import { db } from './lib/db.ts';
import { runJob } from './lib/run.ts';

const STAC = 'https://earth-search.aws.element84.com/v1/search';
const COLLECTION = 'sentinel-2-c1-l2a';
const HALF_M = 2000;          // the picture covers 4 km x 4 km
const CORE_M = 600;           // vegetation change is measured in the middle 1.2 km x 1.2 km
const OUT_PX = 800;
const MAX_CLOUD = 0.03;
const MIN_FOREST_NDVI = 0.6;  // "before": middle of the crop is mostly dense vegetation
const LOST_NDVI = 0.35;       // "after": a pixel counts as cleared below this
const MIN_LOSS_SHARE = 0.03;  // at least 3% of the middle area (about 4 hectares) cleared
const SCENES_PER_WINDOW = 10;

export type Cluster = { id: number; grid_lat: number; grid_lon: number; province_id: number | null; first_detected: string; last_detected: string; alert_count: number };
type Item = { id: string; properties: Record<string, unknown>; assets: Record<string, { href: string; 'raster:bands'?: { scale?: number; offset?: number }[] }> };
export type Scene = { item: Item; date: string; cloud: number; ndviCore: Float32Array; rgb: Buffer; w: number; h: number };

// Clusters at least `km` apart, strongest first.
export function spread<T extends { grid_lat: number; grid_lon: number }>(rows: T[], km: number, n: number): T[] {
  const out: T[] = [];
  for (const r of rows) {
    if (out.length >= n) break;
    const near = out.some((o) => {
      const dLat = (o.grid_lat - r.grid_lat) * 111;
      const dLon = (o.grid_lon - r.grid_lon) * 111 * Math.cos((r.grid_lat * Math.PI) / 180);
      return Math.hypot(dLat, dLon) < km;
    });
    if (!near) out.push(r);
  }
  return out;
}

// Share of the middle area that was dense vegetation before and is bare after.
export function lossShare(before: Float32Array, after: Float32Array): { forestBefore: number; loss: number } {
  let forest = 0, lost = 0, n = 0;
  for (let i = 0; i < before.length; i++) {
    const b = before[i], a = after[i];
    if (!Number.isFinite(b) || !Number.isFinite(a)) continue;
    n++;
    if (b >= MIN_FOREST_NDVI) { forest++; if (a < LOST_NDVI) lost++; }
  }
  return { forestBefore: n ? forest / n : 0, loss: n ? lost / n : 0 };
}

export function cloudShare(scl: ArrayLike<number>): number {
  // Scene classification: 0 no data, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 thin cirrus.
  let bad = 0;
  for (let i = 0; i < scl.length; i++) { const c = scl[i]; if (c === 0 || c === 1 || c === 3 || c === 8 || c === 9 || c === 10) bad++; }
  return scl.length ? bad / scl.length : 1;
}

export function utmDef(epsg: number): string {
  const south = epsg >= 32700;
  return `+proj=utm +zone=${epsg % 100}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

function epsgOf(item: Item): number {
  const p = item.properties;
  const code = (p['proj:code'] as string | undefined) ?? (p['proj:epsg'] != null ? `EPSG:${p['proj:epsg']}` : undefined);
  const n = code ? Number(code.split(':')[1]) : NaN;
  if (!Number.isFinite(n)) throw new Error(`no projection on ${item.id}`);
  return n;
}

async function search(lon: number, lat: number, from: string, to: string): Promise<Item[]> {
  const res = await fetchRetry(STAC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      collections: [COLLECTION], intersects: { type: 'Point', coordinates: [lon, lat] },
      datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, query: { 'eo:cloud_cover': { lt: 80 } },
      sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }], limit: 50,
    }),
  }, { retries: 2, timeoutMs: 60_000 });
  return ((await res.json()) as { features: Item[] }).features ?? [];
}

const tiffs = new Map<string, Promise<GeoTIFFImage>>();
function image(href: string): Promise<GeoTIFFImage> {
  if (!tiffs.has(href)) tiffs.set(href, fromUrl(href).then((t) => t.getImage()));
  return tiffs.get(href)!;
}

// Read the window [x - half, x + half] around a point given in the image's own metres.
async function readWindow(href: string, x: number, y: number, half: number, interleave = false) {
  const img = await image(href);
  const [minX, , , maxY] = img.getBoundingBox();
  const [resX, resY] = img.getResolution();
  const px = Math.abs(resX), py = Math.abs(resY);
  const x0 = Math.round((x - half - minX) / px), x1 = Math.round((x + half - minX) / px);
  const y0 = Math.round((maxY - (y + half)) / py), y1 = Math.round((maxY - (y - half)) / py);
  if (x0 < 0 || y0 < 0 || x1 > img.getWidth() || y1 > img.getHeight()) return null;   // crop falls off this tile
  const data = await img.readRasters({ window: [x0, y0, x1, y1], interleave });
  return { data, w: x1 - x0, h: y1 - y0 };
}

function band(item: Item, key: string) {
  const a = item.assets[key];
  if (!a) throw new Error(`${item.id} has no ${key}`);
  const rb = a['raster:bands']?.[0];
  return { href: a.href, scale: rb?.scale ?? 1, offset: rb?.offset ?? 0 };
}

async function tryScene(item: Item, lon: number, lat: number): Promise<Scene | null> {
  const epsg = epsgOf(item);
  const [x, y] = proj4('EPSG:4326', utmDef(epsg), [lon, lat]);
  const scl = await readWindow(band(item, 'scl').href, x, y, HALF_M);
  if (!scl) return null;
  const cloud = cloudShare((scl.data as unknown as ArrayLike<number>[])[0]);
  if (cloud > MAX_CLOUD) return null;

  const red = band(item, 'red'), nir = band(item, 'nir');
  const [r, n] = await Promise.all([readWindow(red.href, x, y, CORE_M), readWindow(nir.href, x, y, CORE_M)]);
  if (!r || !n) return null;
  const rv = (r.data as unknown as ArrayLike<number>[])[0], nv = (n.data as unknown as ArrayLike<number>[])[0];
  const ndvi = new Float32Array(rv.length);
  for (let i = 0; i < rv.length; i++) {
    if (rv[i] === 0 || nv[i] === 0) { ndvi[i] = NaN; continue; }
    const R = rv[i] * red.scale + red.offset, N = nv[i] * nir.scale + nir.offset;
    ndvi[i] = N + R > 0 ? (N - R) / (N + R) : NaN;
  }
  const vis = await readWindow(band(item, 'visual').href, x, y, HALF_M, true);
  if (!vis) return null;
  const rgb = Buffer.from(vis.data as unknown as Uint8Array);
  return { item, date: String(item.properties.datetime).slice(0, 10), cloud, ndviCore: ndvi, rgb, w: vis.w, h: vis.h };
}

// Scenes are tried clearest-first (by the tile's own cloud figure), then checked over our crop.
async function firstClear(items: Item[], lon: number, lat: number, warnings: string[], label: string): Promise<Scene | null> {
  const clearish = items.slice(0, SCENES_PER_WINDOW);
  const tried: string[] = [];
  for (const it of clearish) {
    try {
      const s = await tryScene(it, lon, lat);
      if (s) return s;
      tried.push(`${String(it.properties.datetime).slice(0, 10)}:${Math.round(Number(it.properties['eo:cloud_cover']))}%`);
    } catch (e) { warnings.push(`${it.id}: ${e instanceof Error ? e.message : e}`); tried.push('err'); }
  }
  console.log(`    ${label}: ${items.length} scenes found, none clear over the crop (${tried.join(' ')})`);
  return null;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(s) + n * 86400_000));

export type Pair = { cluster: Cluster; before: Scene; after: Scene; loss: number; forestBefore: number };

async function pairFor(c: Cluster, warnings: string[]): Promise<Pair | null> {
  const lon = Number(c.grid_lon), lat = Number(c.grid_lat);
  const today = iso(new Date());
  // After: the clearest recent image taken after the alerts started.
  const after = await firstClear(await search(lon, lat, addDays(c.first_detected, 10), today), lon, lat, warnings, `${c.id} after`);
  if (!after) { warnings.push(`cluster ${c.id}: no clear recent image`); return null; }
  // Before: the clearest image from 2 to 18 months before the alerts started.
  const before = await firstClear(await search(lon, lat, addDays(c.first_detected, -540), addDays(c.first_detected, -45)), lon, lat, warnings, `${c.id} before`);
  if (!before) { warnings.push(`cluster ${c.id}: no clear earlier image`); return null; }
  const { forestBefore, loss } = lossShare(before.ndviCore, after.ndviCore);
  console.log(`  cluster ${c.id} (${lat}, ${lon}) ${before.date} → ${after.date}: forest before ${(forestBefore * 100).toFixed(0)}%, cleared ${(loss * 100).toFixed(1)}%`);
  if (forestBefore < 0.3 || loss < MIN_LOSS_SHARE) return null;
  return { cluster: c, before, after, loss, forestBefore };
}

async function jpeg(s: Scene): Promise<Buffer> {
  return sharp(s.rgb, { raw: { width: s.w, height: s.h, channels: 3 } })
    .resize(OUT_PX, OUT_PX, { kernel: 'lanczos3' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}

export function attribution(beforeDate: string, afterDate: string): string {
  const years = [...new Set([beforeDate.slice(0, 4), afterDate.slice(0, 4)])].join(', ');
  return `Contains modified Copernicus Sentinel data ${years}`;
}

// Places with strong alerts that started 1 to 7 months ago: recent enough to matter, old enough
// that at least one dry-season image after the clearing is likely to exist.
async function loadClusters(limit: number): Promise<Cluster[]> {
  const today = iso(new Date());
  const { data, error } = await db().from('deforestation_clusters')
    .select('id, grid_lat, grid_lon, province_id, first_detected, last_detected, alert_count')
    .gte('first_detected', addDays(today, -210)).lte('first_detected', addDays(today, -30))
    .order('alert_count', { ascending: false }).limit(300);
  if (error) throw new Error(`reading clusters: ${error.message}`);
  // Skip places that already have a pair from the last 90 days (waiting, shown or turned down).
  const { data: seen } = await db().from('forest_views').select('lat, lon').gte('created_at', addDays(today, -90));
  const done = new Set((seen ?? []).map((r) => `${Number(r.lat)},${Number(r.lon)}`));
  const fresh = ((data ?? []) as Cluster[]).filter((c) => !done.has(`${Number(c.grid_lat)},${Number(c.grid_lon)}`));
  return spread(fresh, 25, limit);
}

async function main() {
  const dry = process.env.DRY_RUN === '1';
  await runJob('forest-views', async () => {
    const warnings: string[] = [];
    const clusters = await loadClusters(dry ? 20 : 30);
    console.log(`  ${clusters.length} candidate places`);
    const pairs: Pair[] = [];
    for (const c of clusters) {
      try { const p = await pairFor(c, warnings); if (p) pairs.push(p); } catch (e) { warnings.push(`cluster ${c.id}: ${e instanceof Error ? e.message : e}`); }
      if (pairs.length >= 6) break;
    }
    if (dry) {
      await mkdir('forest-views-out', { recursive: true });
      const meta = [];
      for (const p of pairs) {
        const [b, a] = await Promise.all([jpeg(p.before), jpeg(p.after)]);
        await writeFile(`forest-views-out/${p.cluster.id}-before.jpg`, b);
        await writeFile(`forest-views-out/${p.cluster.id}-after.jpg`, a);
        meta.push({ cluster: p.cluster, before: { id: p.before.item.id, date: p.before.date, cloud: p.before.cloud },
          after: { id: p.after.item.id, date: p.after.date, cloud: p.after.cloud }, loss: p.loss, forestBefore: p.forestBefore,
          attribution: attribution(p.before.date, p.after.date) });
      }
      await writeFile('forest-views-out/pairs.json', JSON.stringify(meta, null, 2));
      console.log(`  dry run: ${pairs.length} pairs written to forest-views-out/`);
      return { rows: pairs.length, partial: warnings.length ? warnings.slice(0, 10).join(' | ') : undefined };
    }
    // Publish: upload both pictures and add the pair as 'pending'. Nothing shows on the site until a
    // person sets it to 'approved'.
    const base = `${process.env.SUPABASE_URL!.replace(/\/$/, '')}/storage/v1/object/public/forest-views`;
    let added = 0;
    for (const p of pairs) {
      const key = `${p.cluster.grid_lat}_${p.cluster.grid_lon}_${p.after.date}`.replace(/[^0-9_.-]/g, '');
      const [b, a] = await Promise.all([jpeg(p.before), jpeg(p.after)]);
      for (const [name, buf] of [[`${key}-before.jpg`, b], [`${key}-after.jpg`, a]] as const) {
        const { error } = await db().storage.from('forest-views').upload(name, buf, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' });
        if (error) throw new Error(`uploading ${name}: ${error.message}`);
      }
      const { error, count } = await db().from('forest_views').upsert({
        cluster_id: p.cluster.id, lat: p.cluster.grid_lat, lon: p.cluster.grid_lon, province_id: p.cluster.province_id,
        before_url: `${base}/${key}-before.jpg`, after_url: `${base}/${key}-after.jpg`,
        before_date: p.before.date, after_date: p.after.date, before_scene: p.before.item.id, after_scene: p.after.item.id,
        loss_share: p.loss, forest_before: p.forestBefore, alert_count: p.cluster.alert_count, first_detected: p.cluster.first_detected,
      }, { onConflict: 'lat,lon,after_scene', ignoreDuplicates: true, count: 'exact' });
      if (error) throw new Error(`saving pair: ${error.message}`);
      added += count ?? 0;
    }
    console.log(`  ${added} new pairs waiting for review`);
    return { rows: added, partial: warnings.length ? warnings.slice(0, 10).join(' | ') : undefined };
  });
}

if (isMain(import.meta.url)) main();
