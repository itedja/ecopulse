// "Indonesia today" scroll story: data, wording and small pure helpers.
// Every number shown comes from the same tables as the map; nothing here is estimated.
import { supabase as db } from './supabase';

export type Lang = 'id' | 'en';
export type LngLat = [number, number];
export type Bounds = [LngLat, LngLat];

export type Province = { id: number; name_en: string; name_id: string; fires_7d: number; forest_alerts_7d: number | null };
export type StoryCity = { slug: string; name_en: string; name_id: string; lon: number; lat: number; aqi: number; pm25: number | null;
  pm25Stations: number | null; stations: number; computedAt: string };
export type Wind = { speedKmh: number; fromDeg: number };
export type ForestPair = { id: number; lat: number; lon: number; province_en: string | null; province_id: string | null;
  before_url: string; after_url: string; before_date: string; after_date: string; alert_count: number; first_detected: string; attribution: string };

export type StoryData = {
  fires7d: number; firePoints: LngLat[]; cities: StoryCity[];
  mostFires: (Province & { bounds: Bounds | null }) | null;
  mostForest: (Province & { bounds: Bounds | null; clusters: LngLat[] }) | null;
  wind: Map<string, Wind>;   // by city slug
  pair: ForestPair | null;
};

export const INDONESIA: Bounds = [[95, -11], [141, 6]];

// Box around the middle 90% of points, so one stray detection doesn't zoom the camera out.
export function trimmedBounds(points: LngLat[], keep = 0.9): Bounds | null {
  if (points.length === 0) return null;
  const lons = points.map((p) => p[0]).sort((a, b) => a - b);
  const lats = points.map((p) => p[1]).sort((a, b) => a - b);
  const cut = Math.floor((points.length * (1 - keep)) / 2);
  const pick = (a: number[], i: number) => a[Math.min(a.length - 1, Math.max(0, i))];
  let w = pick(lons, cut), e = pick(lons, lons.length - 1 - cut), s = pick(lats, cut), n = pick(lats, lats.length - 1 - cut);
  // Never zoom closer than about 40 km across.
  const minSpan = 0.35;
  if (e - w < minSpan) { const c = (e + w) / 2; w = c - minSpan / 2; e = c + minSpan / 2; }
  if (n - s < minSpan) { const c = (n + s) / 2; s = c - minSpan / 2; n = c + minSpan / 2; }
  return [[w, s], [e, n]];
}

// Particles drawn for a PM2.5 reading. The same scale is used for every city on the page, so two
// readings can be compared by eye. The scale itself has no meaning beyond that, and the page says so.
export const PER_UGM3 = 30;
export const MAX_PARTICLES = 4000;
export function particleCount(pm25: number | null, perUgm3 = PER_UGM3): number {
  if (pm25 == null || !Number.isFinite(pm25) || pm25 <= 0) return 0;
  return Math.min(MAX_PARTICLES, Math.round(pm25 * perUgm3));
}
export const particlesCapped = (pm25: number | null, perUgm3 = PER_UGM3) => pm25 != null && pm25 * perUgm3 > MAX_PARTICLES;

// Wind direction is where the wind comes FROM; smoke and dust drift the other way.
// Screen coordinates: x to the east, y downwards (so north is negative y).
export function drift(w: Wind | undefined): { dx: number; dy: number } {
  if (!w || !Number.isFinite(w.speedKmh) || !Number.isFinite(w.fromDeg)) return { dx: 0.15, dy: 0 };
  const to = ((w.fromDeg + 180) % 360) * (Math.PI / 180);
  const speed = Math.min(1.6, 0.12 + w.speedKmh / 25);
  return { dx: Math.sin(to) * speed, dy: -Math.cos(to) * speed };
}

export function compass(deg: number, lang: Lang): string {
  const id = ['utara', 'timur laut', 'timur', 'tenggara', 'selatan', 'barat daya', 'barat', 'barat laut'];
  const en = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return (lang === 'id' ? id : en)[i];
}

// The reader's own city if they picked one on the map, otherwise Jakarta; only cities with a reading.
export function pickCity(cities: StoryCity[], saved: string | null): StoryCity | null {
  const usable = cities.filter((c) => c.pm25 != null);
  return usable.find((c) => c.slug === saved) ?? usable.find((c) => c.slug === 'jakarta') ?? usable[0] ?? null;
}
export function cleanest(cities: StoryCity[]): StoryCity | null {
  return cities.filter((c) => c.pm25 != null && c.stations > 0).sort((a, b) => (a.pm25 ?? 0) - (b.pm25 ?? 0))[0] ?? null;
}

// The newest approved before/after pair. Until the first pair has been approved in the database,
// the page uses the one pair reviewed by hand, kept as a file in the site.
async function loadPair(): Promise<ForestPair | null> {
  const { data, error } = await db.from('forest_views_public').select('*').order('rank').limit(1).maybeSingle();
  if (!error && data) return data as ForestPair;
  try {
    const r = await fetch('/story/forest-pair.json', { cache: 'no-store' });
    return r.ok ? ((await r.json()) as ForestPair) : null;
  } catch { return null; }
}

export async function loadStory(): Promise<StoryData> {
  const hour = new Date(); hour.setUTCMinutes(0, 0, 0);
  const [ranks, fires, aq, names, winds, forest, pair] = await Promise.all([
    db.from('province_rankings_7d').select('id, name_en, name_id, fires_7d, forest_alerts_7d'),
    db.from('hotspots_recent').select('latitude, longitude, province_id').not('province_id', 'is', null).limit(5000),
    db.from('city_aq_latest').select('slug, name_en, aqi_us, pm25_ugm3, pm25_station_count, station_count, latitude, longitude, computed_at'),
    db.from('cities').select('id, slug, name_id'),
    db.from('weather_forecasts').select('wind_speed_kmh, wind_direction_deg, weather_points(city_id)').eq('valid_at', hour.toISOString()),
    db.from('deforestation_alerts_public').select('grid_lat, grid_lon, province_id, alert_count').limit(3000),
    loadPair(),
  ]);
  const provinces = (ranks.data ?? []) as Province[];
  const firePts = (fires.data ?? []) as { latitude: number; longitude: number; province_id: number }[];
  const cityRows = (names.data ?? []) as { id: number; slug: string; name_id: string }[];
  const idName = new Map(cityRows.map((c) => [c.slug, c.name_id]));
  const slugOf = new Map(cityRows.map((c) => [c.id, c.slug]));
  const cities: StoryCity[] = ((aq.data ?? []) as { slug: string; name_en: string; aqi_us: number; pm25_ugm3: number | null; pm25_station_count: number | null;
    station_count: number; latitude: number; longitude: number; computed_at: string }[])
    .filter((c) => c.aqi_us > 0)
    .map((c) => ({ slug: c.slug, name_en: c.name_en, name_id: idName.get(c.slug) ?? c.name_en, lon: c.longitude, lat: c.latitude, aqi: c.aqi_us,
      pm25: c.pm25_ugm3, pm25Stations: c.pm25_station_count ?? null, stations: c.station_count, computedAt: c.computed_at }));

  const wind = new Map<string, Wind>();
  for (const w of (winds.data ?? []) as unknown as { wind_speed_kmh: number | null; wind_direction_deg: number | null; weather_points: { city_id: number | null } | null }[]) {
    const slug = w.weather_points?.city_id != null ? slugOf.get(w.weather_points.city_id) : undefined;
    if (slug && w.wind_speed_kmh != null && w.wind_direction_deg != null) wind.set(slug, { speedKmh: w.wind_speed_kmh, fromDeg: w.wind_direction_deg });
  }

  const top = <T,>(a: T[], f: (x: T) => number) => a.filter((x) => f(x) > 0).sort((x, y) => f(y) - f(x))[0] ?? null;
  const mf = top(provinces, (p) => p.fires_7d);
  const mfo = top(provinces, (p) => p.forest_alerts_7d ?? 0);
  const clusters = ((forest.data ?? []) as { grid_lat: number; grid_lon: number; province_id: number; alert_count: number }[]);
  const forestPts = mfo ? clusters.filter((c) => c.province_id === mfo.id).map((c) => [Number(c.grid_lon), Number(c.grid_lat)] as LngLat) : [];

  return {
    fires7d: provinces.reduce((s, p) => s + p.fires_7d, 0),
    firePoints: firePts.map((f) => [f.longitude, f.latitude]),
    cities,
    mostFires: mf ? { ...mf, bounds: trimmedBounds(firePts.filter((f) => f.province_id === mf.id).map((f) => [f.longitude, f.latitude])) } : null,
    mostForest: mfo ? { ...mfo, bounds: trimmedBounds(forestPts), clusters: forestPts } : null,
    wind,
    pair,
  };
}

export const S = {
  id: {
    eyebrow: 'INDONESIA HARI INI', scroll: 'Gulir untuk mulai',
    s0t: (n: string) => `${n} titik api dalam 7 hari terakhir.`,
    s0b: 'Setiap titik oranye adalah panas yang dideteksi satelit NASA. Bukan semuanya kebakaran hutan, tetapi banyak yang terjadi di lahan gambut dan perkebunan.',
    s1t: (p: string, n: string) => `${p} paling banyak: ${n} titik api.`,
    s1b: 'Asap dari sini bisa terbawa angin ratusan kilometer, sampai ke kota lain.',
    s2t: (p: string, n: string) => `${p}: ${n} peringatan kehilangan hutan.`,
    s2b: 'Titik cokelat muda adalah tempat satelit Global Forest Watch melihat tutupan pohon hilang dalam minggu-minggu terakhir.',
    s3t: (c: string) => `Lalu, udara di ${c}.`,
    s3b: 'Gulir sedikit lagi untuk melihat udara yang Anda hirup.',
    src0: 'NASA FIRMS, 7 hari terakhir', src2: 'Global Forest Watch, minggu data satelit terbaru; titik: 90 hari terakhir',
    // forest reveal
    fvTitle: 'Sebelum dan sesudah, dari luar angkasa', fvHint: 'Usap gambar untuk melihat sebelumnya',
    fvBefore: 'Sebelum', fvAfter: 'Sesudah', fvAlerts: (n: string, d: string) => `${n} peringatan Global Forest Watch sejak ${d}.`,
    fvNote: 'Gambar menunjukkan bahwa tutupan pohon hilang. Gambar tidak menunjukkan penyebabnya atau apakah pembukaan ini diizinkan.',
    fvArea: '4 × 4 km, citra satelit Sentinel-2',
    // air
    airTitle: (c: string) => `Udara di ${c} sekarang`,
    airNote: 'Ilustrasi. Banyaknya titik sebanding dengan kadar PM2.5 yang terukur; titik bukan partikel sungguhan. Arah geraknya mengikuti prakiraan angin saat ini.',
    airCapped: 'Titik dibatasi agar ponsel tetap lancar; kadar sebenarnya lebih tinggi.',
    compare: (c: string) => `Bandingkan dengan ${c}`, compareOff: 'Kembali', cleanestNote: 'udara terbersih yang terukur saat ini',
    windNote: (dir: string, kmh: string) => `Angin ke arah ${dir}, ${kmh} km/jam`,
    stations: (n: number, of: number) => `${n} dari ${of} stasiun`,
    openMap: 'Buka peta langsung', touch: 'Sentuh atau geser untuk menyibakkan udara',
  },
  en: {
    eyebrow: 'INDONESIA TODAY', scroll: 'Scroll to begin',
    s0t: (n: string) => `${n} fire hotspots in the last 7 days.`,
    s0b: 'Every orange dot is heat detected by NASA satellites. Not all of it is forest fire, but much of it is on peatland and plantations.',
    s1t: (p: string, n: string) => `${p} has the most: ${n} hotspots.`,
    s1b: 'Smoke from here can travel hundreds of kilometres on the wind, into other cities.',
    s2t: (p: string, n: string) => `${p}: ${n} forest-loss alerts.`,
    s2b: 'Light-brown dots are places where Global Forest Watch satellites saw tree cover disappear in recent weeks.',
    s3t: (c: string) => `And the air in ${c}.`,
    s3b: 'Scroll a little more to see the air you breathe.',
    src0: 'NASA FIRMS, last 7 days', src2: 'Global Forest Watch, latest week of satellite data; dots: last 90 days',
    fvTitle: 'Before and after, from space', fvHint: 'Rub the picture to see before',
    fvBefore: 'Before', fvAfter: 'After', fvAlerts: (n: string, d: string) => `${n} Global Forest Watch alerts since ${d}.`,
    fvNote: 'The pictures show that tree cover was lost. They do not show why, or whether the clearing was allowed.',
    fvArea: '4 × 4 km, Sentinel-2 satellite images',
    airTitle: (c: string) => `The air in ${c} right now`,
    airNote: 'Illustration. The number of dots is proportional to the measured PM2.5 level; the dots are not real particles. They drift with the current wind forecast.',
    airCapped: 'Dots are capped so phones stay smooth; the real level is higher.',
    compare: (c: string) => `Compare with ${c}`, compareOff: 'Back', cleanestNote: 'cleanest air measured right now',
    windNote: (dir: string, kmh: string) => `Wind towards the ${dir}, ${kmh} km/h`,
    stations: (n: number, of: number) => `${n} of ${of} stations`,
    openMap: 'Open the live map', touch: 'Touch or drag to part the air',
  },
};
