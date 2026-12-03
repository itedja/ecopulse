'use client';
// The scroll story: one dark map stays pinned while the text steps scroll past it. Each step moves
// the camera to the place the text talks about. People who ask their phone for less motion get the
// same places without the flight.
import { useEffect, useRef, useState } from 'react';
import { category } from '@/lib/aqi';
import { INDONESIA, type Bounds, type LngLat } from '@/lib/story';

export type Shot =
  | { kind: 'bounds'; bounds: Bounds; pitch?: number; bearing?: number }
  | { kind: 'point'; center: LngLat; zoom: number; pitch?: number; bearing?: number };
export type Step = { id: string; shot: Shot; show: { fires: number; cities: number; forest: number; focus?: LngLat | null }; body: React.ReactNode };

type Props = {
  steps: Step[];
  fires: LngLat[];
  forest: LngLat[];
  cities: { lon: number; lat: number; aqi: number }[];
  label: string;
};

const STYLE = 'https://tiles.openfreemap.org/styles/fiord';
const DARK = { land: '#22355F', sea: '#0F1830' };

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export default function StoryMap({ steps, fires, forest, cities, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<import('maplibre-gl').Map | null>(null);
  const ready = useRef(false);
  const [active, setActive] = useState(0);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const latest = useRef({ fires, forest, cities, steps, active });
  latest.current = { fires, forest, cities, steps, active };

  // Which step is in the middle of the screen.
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
    }, { rootMargin: '-45% 0px -45% 0px' });
    stepRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [steps.length]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ml = (await import('maplibre-gl')).default;
      await import('maplibre-gl/dist/maplibre-gl.css');
      if (cancelled || !box.current) return;
      const m = new ml.Map({ container: box.current, style: STYLE, interactive: false, attributionControl: false,
        bounds: INDONESIA, fitBoundsOptions: { padding: 24 }, maxPitch: 60 });
      // Credit in the top corner, clear of the text cards and of the fade at the bottom.
      m.addControl(new ml.AttributionControl({ compact: true }), 'top-right');
      map.current = m;
      const ro = new ResizeObserver(() => m.resize());
      ro.observe(box.current);
      m.on('load', () => {
        for (const l of m.getStyle().layers ?? []) {
          if (l.type === 'background') m.setPaintProperty(l.id, 'background-color', DARK.land);
          else if (l.id === 'water') m.setPaintProperty(l.id, 'fill-color', DARK.sea);
          else m.setLayoutProperty(l.id, 'visibility', 'none');
        }
        const empty = { type: 'FeatureCollection' as const, features: [] };
        for (const id of ['fires', 'forest', 'cities', 'focus']) m.addSource(id, { type: 'geojson', data: empty });
        m.addLayer({ id: 'forest', type: 'circle', source: 'forest', paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2, 9, 6], 'circle-color': '#D8B48A', 'circle-stroke-color': '#0F1830', 'circle-stroke-width': 1, 'circle-opacity': 0,
          'circle-opacity-transition': { duration: 600 } } });
        m.addLayer({ id: 'fires', type: 'circle', source: 'fires', paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.2, 9, 5], 'circle-color': '#F0894F', 'circle-opacity': 0.9,
          'circle-opacity-transition': { duration: 600 } } });
        m.addLayer({ id: 'cities', type: 'circle', source: 'cities', paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 5, 10, 9], 'circle-color': ['get', 'color'],
          'circle-stroke-color': '#F4F1EA', 'circle-stroke-width': 1.5, 'circle-opacity': 1, 'circle-stroke-opacity': 1,
          'circle-opacity-transition': { duration: 600 }, 'circle-stroke-opacity-transition': { duration: 600 } } });
        m.addLayer({ id: 'focus', type: 'circle', source: 'focus', paint: {
          'circle-radius': 26, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#F4F1EA', 'circle-stroke-width': 2 } });
        ready.current = true;
        draw(); move(true);
      });
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; ready.current = false; };
  }, []);

  function draw() {
    const m = map.current;
    if (!m || !ready.current) return;
    const { fires, forest, cities } = latest.current;
    const pts = (a: LngLat[]) => ({ type: 'FeatureCollection' as const, features: a.map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: c } })) });
    (m.getSource('fires') as import('maplibre-gl').GeoJSONSource).setData(pts(fires));
    (m.getSource('forest') as import('maplibre-gl').GeoJSONSource).setData(pts(forest));
    (m.getSource('cities') as import('maplibre-gl').GeoJSONSource).setData({ type: 'FeatureCollection', features: cities.map((c) => ({
      type: 'Feature', properties: { color: category(c.aqi)?.color ?? '#94A3B8' }, geometry: { type: 'Point', coordinates: [c.lon, c.lat] } })) });
  }

  function move(first = false) {
    const m = map.current;
    if (!m || !ready.current) return;
    const { steps, active } = latest.current;
    const s = steps[active];
    if (!s) return;
    m.setPaintProperty('fires', 'circle-opacity', 0.9 * s.show.fires);
    m.setPaintProperty('forest', 'circle-opacity', 0.95 * s.show.forest);
    m.setPaintProperty('cities', 'circle-opacity', s.show.cities);
    m.setPaintProperty('cities', 'circle-stroke-opacity', s.show.cities);
    (m.getSource('focus') as import('maplibre-gl').GeoJSONSource).setData({ type: 'FeatureCollection',
      features: s.show.focus ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: s.show.focus } }] : [] });

    const still = first || reducedMotion();
    const phone = (box.current?.clientWidth ?? 800) < 700;
    // On phones the text card sits over the lower part of the map; keep the subject above it.
    const padding = phone ? { top: 70, bottom: Math.round((box.current?.clientHeight ?? 700) * 0.42), left: 24, right: 24 }
      : { top: 60, bottom: 60, left: 460, right: 60 };
    const shot = s.shot;
    if (shot.kind === 'bounds') {
      const cam = m.cameraForBounds(shot.bounds, { padding, bearing: shot.bearing ?? 0, pitch: shot.pitch ?? 0 });
      if (!cam) return;
      const opts = { ...cam, pitch: shot.pitch ?? 0, bearing: shot.bearing ?? 0 };
      if (still) m.jumpTo(opts); else m.flyTo({ ...opts, duration: 2200, essential: false, curve: 1.4 });
    } else {
      const opts = { center: shot.center, zoom: shot.zoom, pitch: shot.pitch ?? 0, bearing: shot.bearing ?? 0, padding };
      if (still) m.jumpTo(opts); else m.flyTo({ ...opts, duration: 2400, essential: false, curve: 1.4 });
    }
  }

  useEffect(() => { draw(); });            // new numbers
  useEffect(() => { move(); }, [active]);   // new step

  return (
    <section className="st-story">
      <div className="st-sticky"><div ref={box} className="st-map" role="img" aria-label={label} /></div>
      <div className="st-steps">
        {steps.map((s, i) => (
          <div key={s.id} ref={(el) => { stepRefs.current[i] = el; }} data-i={i} className={`st-step${i === active ? ' on' : ''}`}>
            <div className="st-card">{s.body}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
