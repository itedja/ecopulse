'use client';
// The home-page story: map fly-through (fires → forest loss → a satellite before/after → your city),
// then the air dots. Nothing here loads until the reader scrolls near it, so the top of the page stays fast.
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { loadStory, pickCity, cleanest, S, type StoryData, type Lang } from '@/lib/story';
import type { Step } from '@/components/StoryMap';

const StoryMap = dynamic(() => import('@/components/StoryMap'), { ssr: false });
const AirParticles = dynamic(() => import('@/components/AirParticles'), { ssr: false });
const ForestReveal = dynamic(() => import('@/components/ForestReveal'), { ssr: false });

export default function HomeStory({ lang }: { lang: Lang }) {
  const t = S[lang];
  const root = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [data, setData] = useState<StoryData | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    try { setSaved(localStorage.getItem('ep.city')); } catch { /* private mode */ }
    const el = root.current;
    if (!el || !('IntersectionObserver' in window)) { setNear(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => { if (near) loadStory().then(setData).catch(() => {}); }, [near]);

  const fmt = (n: number) => n.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US');
  const city = data ? pickCity(data.cities, saved) : null;
  const clean = data ? cleanest(data.cities) : null;
  const pname = (p: { name_en: string; name_id: string }) => (lang === 'id' ? p.name_id : p.name_en);

  // The hero above already shows all of Indonesia, so the story starts where the most fires are.
  const steps: Step[] = useMemo(() => {
    if (!data) return [];
    const out: Step[] = [];
    if (data.mostFires?.bounds) out.push({
      id: 'fires', shot: { kind: 'bounds', bounds: data.mostFires.bounds, pitch: 45, bearing: -12 }, show: { fires: 1, cities: 0.25, forest: 0 },
      body: <><p className="st-eyebrow">{t.eyebrow}</p><h2>{t.s1t(pname(data.mostFires), fmt(data.mostFires.fires_7d))}</h2><p>{t.s1b}</p><p className="st-src">{t.src0}</p></>,
    });
    if (data.mostForest?.bounds) out.push({
      id: 'forest', shot: { kind: 'bounds', bounds: data.mostForest.bounds, pitch: 50, bearing: 14 }, show: { fires: 0, cities: 0, forest: 1 },
      body: <><h2>{t.s2t(pname(data.mostForest), fmt(data.mostForest.forest_alerts_7d ?? 0))}</h2><p>{t.s2b}</p><p className="st-src">{t.src2}</p></>,
    });
    if (data.pair) out.push({
      id: 'pair', shot: { kind: 'point', center: [data.pair.lon, data.pair.lat], zoom: 9.5, pitch: 55, bearing: 20 },
      show: { fires: 0, cities: 0, forest: 1, focus: [data.pair.lon, data.pair.lat] },
      body: <><h2>{t.fvTitle}</h2><ForestReveal pair={data.pair} lang={lang} /></>,
    });
    if (city) out.push({
      id: 'city', shot: { kind: 'point', center: [city.lon, city.lat], zoom: 9, pitch: 55, bearing: -20 },
      show: { fires: 0.6, cities: 1, forest: 0, focus: [city.lon, city.lat] },
      body: <><h2>{t.s3t(lang === 'id' ? city.name_id : city.name_en)}</h2><p>{t.s3b}</p></>,
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, lang, city?.slug]);

  return (
    <div ref={root} className="st" aria-label={t.eyebrow}>
      {!data ? <div className="st-wait" aria-hidden="true" /> : (
        <>
          {steps.length > 0 && <StoryMap steps={steps} fires={data.firePoints} forest={data.mostForest?.clusters ?? []}
            cities={data.cities.map((c) => ({ lon: c.lon, lat: c.lat, aqi: c.aqi }))} label={t.eyebrow} />}
          {city && <AirParticles city={city} other={clean} winds={data.wind} lang={lang} />}
        </>
      )}
    </div>
  );
}
