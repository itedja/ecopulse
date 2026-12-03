'use client';
import { useEffect, useMemo, useState } from 'react';
import StoryMap, { type Step } from '@/components/StoryMap';
import AirParticles from '@/components/AirParticles';
import ForestReveal from '@/components/ForestReveal';
import { loadStory, pickCity, cleanest, INDONESIA, S, type StoryData, type Lang } from '@/lib/story';
import { supabaseConfigured } from '@/lib/supabase';

export default function Lab() {
  const [lang, setLang] = useState<Lang>('id');
  const [data, setData] = useState<StoryData | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const t = S[lang];

  useEffect(() => {
    try {
      const l = localStorage.getItem('ep.lang'); if (l === 'en' || l === 'id') setLang(l);
      setSaved(localStorage.getItem('ep.city'));
    } catch { /* private mode */ }
    if (supabaseConfigured) loadStory().then(setData).catch(() => {});
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const choose = (l: Lang) => { setLang(l); try { localStorage.setItem('ep.lang', l); } catch { /* private mode */ } };

  const fmt = (n: number) => n.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US');
  const city = data ? pickCity(data.cities, saved) : null;
  const clean = data ? cleanest(data.cities) : null;
  const pname = (p: { name_en: string; name_id: string }) => (lang === 'id' ? p.name_id : p.name_en);

  const steps: Step[] = useMemo(() => {
    if (!data) return [];
    const out: Step[] = [{
      id: 'all', shot: { kind: 'bounds', bounds: INDONESIA }, show: { fires: 1, cities: 0.35, forest: 0 },
      body: <><p className="st-eyebrow">{t.eyebrow}</p><h2>{t.s0t(fmt(data.fires7d))}</h2><p>{t.s0b}</p><p className="st-src">{t.src0}</p></>,
    }];
    if (data.mostFires?.bounds) out.push({
      id: 'fires', shot: { kind: 'bounds', bounds: data.mostFires.bounds, pitch: 45, bearing: -12 }, show: { fires: 1, cities: 0.25, forest: 0 },
      body: <><h2>{t.s1t(pname(data.mostFires), fmt(data.mostFires.fires_7d))}</h2><p>{t.s1b}</p><p className="st-src">{t.src0}</p></>,
    });
    if (data.mostForest?.bounds) out.push({
      id: 'forest', shot: { kind: 'bounds', bounds: data.mostForest.bounds, pitch: 50, bearing: 14 }, show: { fires: 0.25, cities: 0, forest: 1 },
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
    <div className="lp st">
      <header className="lp-top st-top">
        <a className="brand" href="/"><span className="brand-mark" aria-hidden="true" /><span className="brand-name">EcoPulse</span><span className="brand-sub">Indonesia</span></a>
        <div className="lang" role="group" aria-label="Language">
          <button aria-pressed={lang === 'en'} onClick={() => choose('en')}>EN</button>
          <button aria-pressed={lang === 'id'} onClick={() => choose('id')}>ID</button>
        </div>
      </header>
      <p className="st-preview">{lang === 'id' ? 'Pratinjau desain baru. Belum tampil di halaman utama.' : 'Preview of the new design. Not on the home page yet.'}</p>

      {!data ? <p className="st-loading" role="status">{lang === 'id' ? 'Memuat data langsung…' : 'Loading live data…'}</p> : (
        <StoryMap steps={steps} fires={data.firePoints} forest={data.mostForest?.clusters ?? []}
          cities={data.cities.map((c) => ({ lon: c.lon, lat: c.lat, aqi: c.aqi }))} label={t.eyebrow} />
      )}

      {data && city && <AirParticles city={city} other={clean} winds={data.wind} lang={lang} />}

      <div className="st-end"><a className="lp-btn lp-btn-dark" href="/app">{t.openMap}</a></div>
    </div>
  );
}
