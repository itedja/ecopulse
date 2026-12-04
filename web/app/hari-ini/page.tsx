'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, supabaseConfigured, type City, type CityAq, type Forecast } from '@/lib/supabase';
import { T, type Lang, cityTimeZone, hhmm } from '@/lib/i18n';
import { category, advice, cleanestWindow, calibrateForecast, isNextLocalDay, type Category } from '@/lib/aqi';
import { upwindFires, compass } from '@/lib/smoke';
import { isInstalledApp } from '@/lib/handoff';
import { W, fmt, localDay, partOfDay, resolve, tally, type Guess, type Logged, type Pick, type Snapshot } from '@/lib/today';

const REFRESH_MS = 5 * 60_000;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
function readJson<V>(k: string, fallback: V): V {
  try { const v = store.get(k); return v ? (JSON.parse(v) as V) : fallback; } catch { return fallback; }
}

type Fire = { latitude: number; longitude: number; confidence: string; province_id: number | null };
type WRow = { wind_speed_kmh: number | null; wind_direction_deg: number | null; weather_points: { city_id: number | null } | null };
type Data = { cities: City[]; aq: CityAq[]; forecast: Forecast[]; fires: Fire[]; wind: WRow[] };
const EMPTY: Data = { cities: [], aq: [], forecast: [], fires: [], wind: [] };

async function loadAll(): Promise<Data> {
  const hour = new Date(); hour.setUTCMinutes(0, 0, 0);
  const [cities, aq, forecast, fires, wind] = await Promise.all([
    supabase.from('cities').select('id, slug, name_en, name_id, latitude, longitude, province_id').eq('is_featured', true).order('name_en'),
    supabase.from('city_aq_latest').select('*'),
    supabase.from('city_aq_forecast').select('city_id, slug, valid_at, aqi_forecast, pm25_forecast').order('valid_at'),
    supabase.from('hotspots_recent').select('latitude, longitude, confidence, province_id').limit(5000),
    supabase.from('weather_forecasts').select('wind_speed_kmh, wind_direction_deg, weather_points(city_id)').eq('valid_at', hour.toISOString()),
  ]);
  return {
    cities: (cities.data ?? []) as City[],
    aq: (aq.data ?? []) as CityAq[],
    forecast: (forecast.data ?? []) as Forecast[],
    fires: ((fires.data ?? []) as Fire[]).filter((f) => f.province_id != null),
    wind: (wind.data ?? []) as unknown as WRow[],
  };
}

export default function Today() {
  const [data, setData] = useState<Data>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [lang, setLang] = useState<Lang>('id');
  const [slug, setSlug] = useState('jakarta');
  const [saved, setSaved] = useState<string[]>([]);
  const [guess, setGuess] = useState<Guess | null>(null);
  const [log, setLog] = useState<Logged[]>([]);
  const [last, setLast] = useState<{ kind: 'done'; entry: Logged } | { kind: 'unknown' } | null>(null);
  const [snaps, setSnaps] = useState<Snapshot[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [installed, setInstalled] = useState(false);   // home-screen app: stay inside the app
  const t = T[lang];
  const w = W[lang];

  useEffect(() => {
    const l = store.get('ep.lang'); if (l === 'en' || l === 'id') setLang(l);
    const c = store.get('ep.city'); if (c) setSlug(c);
    setSaved(readJson<string[]>('ep.places', []));
    setGuess(readJson<Guess | null>('ep.guess', null));
    setLog(readJson<Logged[]>('ep.guessLog', []));
    setInstalled(isInstalledApp());
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const refresh = useCallback(async () => {
    if (!supabaseConfigured) { setLoaded(true); return; }
    try { setData(await loadAll()); } finally { setLoaded(true); setNow(Date.now()); }
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, REFRESH_MS);
    const onShow = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onShow); };
  }, [refresh]);

  const city = data.cities.find((c) => c.slug === slug) ?? data.cities[0] ?? null;
  const reading = data.aq.find((a) => a.slug === city?.slug) ?? null;
  const cat = category(reading?.aqi_us);
  const tz = city ? cityTimeZone(city.slug) : { tz: 'Asia/Jakarta', label: 'WIB' };
  const name = (c: City) => (lang === 'en' ? c.name_en : c.name_id);
  const today = localDay(new Date(now), tz.tz);

  const forecast = useMemo(() => calibrateForecast(
    data.forecast.filter((f) => f.slug === city?.slug),
    reading ? { pm25: reading.pm25_ugm3, aqi: reading.aqi_us } : null,
  ), [data.forecast, city?.slug, reading]);
  const best = useMemo(() => cleanestWindow(forecast, tz.tz), [forecast, tz.tz]);
  const cityWind = data.wind.find((x) => x.weather_points?.city_id === city?.id) ?? null;
  const smoke = useMemo(() => (city ? upwindFires(city, cityWind?.wind_direction_deg ?? null, cityWind?.wind_speed_kmh ?? null, data.fires) : null),
    [city, cityWind, data.fires]);
  const minutesOld = reading ? Math.max(0, Math.round((now - new Date(reading.computed_at).getTime()) / 60_000)) : 0;

  // The guess city's readings for the last three days, used only to score the guess.
  const guessCity = guess ? data.cities.find((c) => c.slug === guess.slug) ?? null : null;
  useEffect(() => {
    if (!guessCity || !supabaseConfigured) return;
    supabase.from('city_aq_snapshots').select('computed_at, pm25_ugm3').eq('city_id', guessCity.id)
      .gt('computed_at', new Date(Date.now() - 3 * 86400_000).toISOString()).order('computed_at').limit(400)
      .then(({ data: rows }) => setSnaps((rows ?? []) as Snapshot[]));
  }, [guessCity]);
  // Score a finished guess once, move it to the log, and show the result today.
  useEffect(() => {
    if (!guess || !guessCity || snaps.length === 0) return;
    const r = resolve(guess, snaps, cityTimeZone(guess.slug).tz, new Date(now));
    if (r.state === 'pending') return;
    if (r.state === 'done') {
      const entry: Logged = { ...guess, outcome: r.outcome, before: r.before, after: r.after };
      const next = [...log, entry].slice(-30);
      setLog(next); store.set('ep.guessLog', JSON.stringify(next));
      setLast({ kind: 'done', entry });
    } else setLast({ kind: 'unknown' });
    setGuess(null); store.set('ep.guess', 'null');
  }, [guess, guessCity, snaps, now]); // eslint-disable-line react-hooks/exhaustive-deps

  const makeGuess = (pick: Pick) => {
    if (!city || guess) return;
    const g: Guess = { slug: city.slug, day: today, pick };
    setGuess(g); store.set('ep.guess', JSON.stringify(g));
  };
  const score = tally(log);

  const chooseCity = (s: string) => { setSlug(s); store.set('ep.city', s); };
  const chooseLang = (l: Lang) => { setLang(l); store.set('ep.lang', l); };
  const isSaved = !!city && saved.includes(city.slug);
  const toggleSave = () => {
    if (!city) return;
    const next = isSaved ? saved.filter((s) => s !== city.slug) : [...saved, city.slug].slice(-6);
    setSaved(next); store.set('ep.places', JSON.stringify(next));
  };
  const savedRows = saved.map((s) => ({ c: data.cities.find((x) => x.slug === s), a: data.aq.find((x) => x.slug === s) }))
    .filter((r): r is { c: City; a: CityAq | undefined } => !!r.c);

  return (
    <div className="td">
      <header className="topbar">
        {installed ? (
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">EcoPulse</span>
            <span className="brand-sub">Indonesia</span>
          </div>
        ) : (
          <a className="brand brand-home" href="/">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">EcoPulse</span>
            <span className="brand-sub">Indonesia</span>
          </a>
        )}
        <label className="city-select">
          <span className="sr-only">{t.city}</span>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>
          <select value={city?.slug ?? slug} onChange={(e) => chooseCity(e.target.value)}>
            {data.cities.map((c) => <option key={c.slug} value={c.slug}>{name(c)}</option>)}
          </select>
        </label>
        <div className="lang" role="group" aria-label="Language">
          <button aria-pressed={lang === 'en'} onClick={() => chooseLang('en')}>EN</button>
          <button aria-pressed={lang === 'id'} onClick={() => chooseLang('id')}>ID</button>
        </div>
      </header>

      <nav className="td-nav" aria-label={w.title}>
        <a href="/hari-ini" aria-current="page">{w.nav.today}</a>
        <a href="/app">{w.nav.map}</a>
        <a href="/aksi">{w.nav.aksi}</a>
      </nav>

      <main className="td-main">
        <h1 className="td-h1">{w.when[partOfDay(new Date(now), tz.tz)]} {w.at} {city ? name(city) : '…'}</h1>

        <div className="td-grid">
          <div className="td-col">
            <section className="td-card" aria-live="polite">
              {!loaded ? <p className="muted">{w.loading}</p> : !reading || !cat ? <p className="muted">{w.noData}</p> : (
                <>
                  <div className="td-now">
                    <span className="td-big">{reading.aqi_us}</span>
                    <span className="td-now-meta">
                      <span className="td-badge" style={{ background: cat.color, color: cat.ink }}>{t.cats[cat.key]}</span>
                      <span className="small muted">US AQI{reading.pm25_ugm3 != null ? ` · PM2.5 ${fmt(Number(reading.pm25_ugm3), lang)} µg/m³` : ''}</span>
                    </span>
                  </div>
                  <p className="td-verdict">{t.verdict[cat.key as Category]}</p>
                  <div className="td-tiles">
                    <div><span className="label">{t.exercise}</span><b>{advice(cat.key, lang).exercise}</b></div>
                    <div><span className="label">{t.mask}</span><b>{advice(cat.key, lang).mask}</b></div>
                  </div>
                  <p className="td-src">{w.updated(minutesOld)} · {t.stations(reading.station_count)} · {w.source} · {w.notAdvice}</p>
                </>
              )}
            </section>

            {loaded && reading && cat && (
              <section className="td-card">
                <div className="td-row">
                  <span className="label">{w.best}</span>
                  {best && cat.key !== 'good' ? (
                    <b className="td-good">{isNextLocalDay(best.start, new Date(now), tz.tz) ? `${w.tomorrow} ` : ''}{hhmm(best.start, tz.tz)}–{hhmm(best.end, tz.tz)}</b>
                  ) : cat.key === 'good' ? <b className="td-good">{w.goodNow}</b> : null}
                </div>
                {forecast.length > 0 ? (
                  <div className="strip" aria-label={t.forecast}>
                    <div className="bars">
                      {forecast.slice(0, 24).map((f) => {
                        const c = category(f.aqi_forecast)!;
                        return <div key={f.valid_at} className="bar" title={`${hhmm(new Date(f.valid_at), tz.tz)} · AQI ${f.aqi_forecast}`}
                          style={{ height: `${Math.min(100, 15 + (f.aqi_forecast / 200) * 85)}%`, background: c.color }} />;
                      })}
                    </div>
                    <div className="bar-axis mono">
                      <span>{t.now}</span>
                      <span>{forecast[8] && hhmm(new Date(forecast[8].valid_at), tz.tz)}</span>
                      <span>{forecast[16] && hhmm(new Date(forecast[16].valid_at), tz.tz)}</span>
                      <span>{forecast[23] && hhmm(new Date(forecast[23].valid_at), tz.tz)} {tz.label}</span>
                    </div>
                  </div>
                ) : <p className="small muted">{w.bestNone}</p>}
              </section>
            )}

            {smoke && smoke.count > 0 && cityWind?.wind_direction_deg != null && (
              <a className="td-card td-smoke" href="/app">
                <b>{w.smokeTitle(smoke.count)}</b>
                <span className="small">{w.smokeLine(compass(cityWind.wind_direction_deg, lang), Math.round(cityWind.wind_speed_kmh ?? 0), smoke.nearestKm)} · NASA FIRMS, Open-Meteo</span>
                <span className="small td-more">{w.openMap} ›</span>
              </a>
            )}
          </div>

          <div className="td-col">
            {last && (
              <section className={`td-card td-result td-${last.kind === 'done' ? last.entry.outcome : 'unknown'}`} aria-live="polite">
                {last.kind === 'done' ? (
                  <>
                    <b>{w.result[last.entry.outcome]}</b>
                    <span className="small">{w.resultLine(last.entry.before, last.entry.after)}</span>
                  </>
                ) : <span className="small">{w.unknown}</span>}
                {score.total > 0 && <span className="small muted">{w.tally(score.right, score.total)}</span>}
              </section>
            )}

            {(() => {
              const gc = guess ? guessCity : city;
              if (!gc) return null;
              const prev = !!guess && guess.day !== today;   // yesterday's guess, scored after 09:00 today
              return (
                <section className="td-card td-guess" aria-label={w.guessTag}>
                  <span className="td-tag">{w.guessTag}</span>
                  <p className="td-q">{prev ? w.guessQPrev(name(gc)) : w.guessQ(name(gc))}</p>
                  <div className="td-picks">
                    <button type="button" aria-pressed={guess?.pick === 'cleaner'} disabled={!!guess} onClick={() => makeGuess('cleaner')}>{w.cleaner}</button>
                    <button type="button" aria-pressed={guess?.pick === 'dirtier'} disabled={!!guess} onClick={() => makeGuess('dirtier')}>{w.dirtier}</button>
                  </div>
                  {guess && <p className="td-saved" role="status">{prev ? w.savedPrev : w.saved}</p>}
                  <p className="td-rule">{w.rule}</p>
                </section>
              );
            })()}

            <section className="td-card">
              <div className="td-row">
                <span className="label">{w.places}</span>
                {city && <button type="button" className="link-btn" onClick={toggleSave}>{isSaved ? w.unsave(name(city)) : w.save(name(city))}</button>}
              </div>
              {savedRows.length === 0 ? <p className="small muted">{w.placesNone}</p> : (
                <ul className="td-places">
                  {savedRows.map(({ c, a }) => {
                    const k = category(a?.aqi_us);
                    return (
                      <li key={c.slug}>
                        <button type="button" aria-current={c.slug === city?.slug} onClick={() => chooseCity(c.slug)}>
                          <span>{name(c)}</span>
                          <span className="td-chip" style={k ? { background: k.color, color: k.ink } : undefined}>{a?.aqi_us ?? '–'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="small muted">{w.placesNote}</p>
            </section>

            <section className="td-card td-done">
              {guess ? <><b>{w.doneTitle}</b><span className="small muted">{w.doneLine}</span></>
                : <><b>{w.oneMore}</b><span className="small muted">{w.oneMoreLine}</span></>}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
