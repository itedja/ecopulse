'use client';
// "What this air does to you": the measured PM2.5 for the reader's city, shown as the path the particles
// take through a breathing body (nose, lungs, blood), with the health facts WHO and US EPA state, a plain
// comparison with the WHO guideline, and the app's own advice for today. The moving dots are an
// illustration: how many there are follows the measured level; they are not a count of real particles.
import { useEffect, useRef, useState } from 'react';
import { category, advice } from '@/lib/aqi';
import { T } from '@/lib/i18n';
import type { StoryCity, Lang } from '@/lib/story';

const WHO_24H = 15;   // µg/m³, WHO global air quality guidelines 2021, PM2.5 24-hour level
// Indonesia's own legal limit: PP 22/2021, Lampiran VII (Baku Mutu Udara Ambien), PM2.5, 24 jam = 55 µg/m³
// (1 tahun = 15 µg/m³). Checked against the official State Secretariat copy on 4 Dec 2026.
const NATIONAL_24H = 55;
const NATIONAL_URL = 'https://jdih.setkab.go.id/puu/buka_puu/176367/Lampiran_VII_Salinan_PP_Nomor_22_Tahun_2021.pdf';

const L = {
  id: {
    eyebrow: 'APA ARTINYA BAGI TUBUH ANDA', title: (c: string) => `Udara di ${c} sekarang`,
    steps: [
      { h: 'Hidung dan tenggorokan', b: 'Debu yang besar tertahan di saluran napas atas. PM2.5 sekitar 30 kali lebih kecil dari lebar sehelai rambut.' },
      { h: 'Paru-paru', b: 'Karena sekecil itu, PM2.5 bisa masuk jauh ke dalam paru-paru.' },
      { h: 'Aliran darah', b: 'Sebagian bisa masuk ke aliran darah dan berdampak pada jantung, otak (stroke), dan pernapasan.' },
    ],
    stepsSrc: 'Sumber: WHO, US EPA',
    now: 'Sekarang', who: 'Pedoman WHO, rata-rata 24 jam', national: 'Baku mutu nasional, rata-rata 24 jam',
    nationalSrc: 'PP 22/2021, Lampiran VII',
    above: 'Bacaan terbaru lebih tinggi dari angka baku mutu harian nasional.', below: 'Bacaan terbaru di bawah angka baku mutu harian nasional.',
    whoNote: 'Angka sekarang adalah bacaan terbaru, bukan rata-rata 24 jam, jadi ini perbandingan kasar, bukan penilaian resmi. Bukan nasihat hukum.',
    today: 'Hari ini', exercise: 'Olahraga di luar', mask: 'Masker di luar',
    compare: (c: string) => `Bandingkan dengan ${c}`, back: 'Kembali', cleanestNote: 'udara terbersih yang terukur saat ini',
    stations: (n: number, of: number) => `${n} dari ${of} stasiun`,
    dotsNote: 'Ilustrasi: banyaknya titik mengikuti kadar PM2.5 yang terukur. Titik bukan partikel sungguhan.',
    disclaimer: 'Panduan umum, bukan nasihat medis.',
  },
  en: {
    eyebrow: 'WHAT IT MEANS FOR YOUR BODY', title: (c: string) => `The air in ${c} right now`,
    steps: [
      { h: 'Nose and throat', b: 'Larger dust gets caught in the upper airways. PM2.5 is about 30 times smaller than the width of a hair.' },
      { h: 'Lungs', b: 'Because it is that small, PM2.5 can get deep into the lungs.' },
      { h: 'Bloodstream', b: 'Some can enter the bloodstream, affecting the heart, the brain (stroke) and breathing.' },
    ],
    stepsSrc: 'Sources: WHO, US EPA',
    now: 'Now', who: 'WHO guideline, 24-hour average', national: 'Indonesian legal standard, 24-hour average',
    nationalSrc: 'PP 22/2021, Annex VII',
    above: 'The latest reading is higher than the national daily standard.', below: 'The latest reading is below the national daily standard.',
    whoNote: 'The current figure is the latest reading, not a 24-hour average, so this is a rough comparison, not an official assessment. Not legal advice.',
    today: 'Today', exercise: 'Exercise outside', mask: 'Mask outside',
    compare: (c: string) => `Compare with ${c}`, back: 'Back', cleanestNote: 'cleanest air measured right now',
    stations: (n: number, of: number) => `${n} of ${of} stations`,
    dotsNote: 'Illustration: the number of dots follows the measured PM2.5 level. The dots are not real particles.',
    disclaimer: 'General guidance, not medical advice.',
  },
};

// The body, in a 360 x 460 drawing. Head in profile facing left (the air comes from the left), torso from the front.
const NOSE: [number, number] = [134, 124];
const AIRWAY: [number, number][] = [[138, 122], [160, 117], [178, 124], [194, 150], [199, 190], [201, 230], [202, 262]];
const LUNG_L = { cx: 166, cy: 326, rx: 26, ry: 46 };
const LUNG_R = { cx: 240, cy: 326, rx: 26, ry: 46 };
const HEART: [number, number] = [205, 362];
const VESSEL: [number, number][] = [[205, 372], [205, 410], [190, 440]];

type Dot = { x: number; y: number; vx: number; vy: number; stage: 0 | 1 | 2 | 3 | 4; path: [number, number][]; k: number; life: number; r: number; blood: boolean };

function along(path: [number, number][], k: number): [number, number] {
  const n = path.length - 1, f = Math.min(n - 1e-6, Math.max(0, k * n)), i = Math.floor(f), t = f - i;
  return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
}

export default function AirBody({ city, other, lang }: { city: StoryCity; other: StoryCity | null; lang: Lang }) {
  const t = L[lang];
  const [comparing, setComparing] = useState(false);
  const shown = comparing && other ? other : city;
  const [stage, setStage] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const level = useRef(shown.pm25 ?? 0);
  const lungs = useRef<SVGGElement>(null);
  useEffect(() => { level.current = shown.pm25 ?? 0; }, [shown.pm25]);

  const cat = category(shown.aqi);
  const adv = cat ? advice(cat.key, lang) : null;
  const name = (c: StoryCity) => (lang === 'id' ? c.name_id : c.name_en);
  const fmt = (n: number) => n.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 1 });

  // Step through nose -> lungs -> blood, unless the reader picks one.
  const picked = useRef(false);
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still) return;
    const id = setInterval(() => { if (!picked.current) setStage((s) => (s + 1) % 3); }, 3600);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let raf = 0, visible = true, s = 1, last = performance.now(), clock = 0;
    const dots: Dot[] = [];
    const resize = () => { const w = cv.clientWidth; s = w / 360; cv.width = Math.round(w * dpr); cv.height = Math.round(460 * s * dpr); ctx.setTransform(dpr * s, 0, 0, dpr * s, 0, 0); };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(cv);
    const outsideTarget = () => Math.min(700, Math.round(level.current * 4));
    // A soft cloud of air in front of the face (normal spread around a centre), thinning at its edges.
    const gauss = () => { let u = 0; for (let j = 0; j < 4; j++) u += Math.random(); return (u - 2) / 0.58; };
    const CLOUD = { x: 70, y: 128, sx: 34, sy: 46 };
    const place = (d: { x: number; y: number }) => { d.x = CLOUD.x + gauss() * CLOUD.sx; d.y = CLOUD.y + gauss() * CLOUD.sy; };
    const spawn = (): Dot => { const d: Dot = { x: 0, y: 0, vx: 0, vy: 0, stage: 0, path: AIRWAY, k: 0, life: 1, r: 0.7 + Math.random() * 1.2, blood: Math.random() < 0.15 }; place(d); return d; };
    const edgeFade = (d: Dot) => { const q = ((d.x - CLOUD.x) / (CLOUD.sx * 2.2)) ** 2 + ((d.y - CLOUD.y) / (CLOUD.sy * 2.2)) ** 2; return Math.max(0, 1 - q); };
    const lungPoint = (): [number, number] => {
      const lung = Math.random() < 0.5 ? LUNG_L : LUNG_R; const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random());
      return [lung.cx + Math.cos(a) * lung.rx * rr, lung.cy + Math.sin(a) * lung.ry * rr];
    };
    const frame = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
      // One breath every 4 s: in for 1.6 s.
      const phase = (clock % 4) / 4, inh = phase < 0.4 ? Math.sin((phase / 0.4) * Math.PI) : 0;
      // the lungs swell a little with each breath (set directly, so React does not redraw 60 times a second)
      lungs.current?.setAttribute('transform', `translate(203 326) scale(${1 + 0.035 * inh}) translate(-203 -326)`);
      let outside = 0;
      for (const d of dots) if (d.stage === 0) outside++;
      const goal = outsideTarget();
      for (let i = outside; i < goal; i++) { dots.push(spawn()); outside++; }
      ctx.clearRect(0, 0, 360, 460);
      for (let i = dots.length - 1; i >= 0; i--) {
        const d = dots[i];
        if (d.stage === 0) {
          if (outside > goal && Math.random() < 0.05) { dots.splice(i, 1); outside--; continue; }   // air getting cleaner
          // drift in the air; while breathing in, dots near the face are drawn to the nose
          const dx = NOSE[0] - d.x, dy = NOSE[1] - d.y, dist = Math.hypot(dx, dy) || 1;
          const pull = inh > 0 && dist < 90 ? (inh * 40) / dist : 0;
          d.vx = d.vx * 0.92 + (Math.sin(clock * 0.7 + d.y) * 4 + dx * pull) * dt;
          d.vy = d.vy * 0.92 + (Math.cos(clock * 0.5 + d.x) * 4 + dy * pull) * dt;
          if (d.x > 118 && !(pull > 0)) d.vx -= (d.x - 118) * 0.6 * dt;   // the face is not a wall: a soft push back
          d.x += d.vx; d.y += d.vy;
          if (dist < 7 && inh > 0) { d.stage = 1; d.k = 0; }
          if (edgeFade(d) <= 0 || d.x > 150) place(d);
        } else if (d.stage === 1) {
          d.k += dt * 0.9;
          [d.x, d.y] = along(AIRWAY, d.k);
          if (d.k >= 1) { d.stage = 2; d.k = 0; d.path = [[d.x, d.y], lungPoint()]; }
        } else if (d.stage === 2) {
          d.k += dt * 1.3;
          [d.x, d.y] = along(d.path, d.k);
          if (d.k >= 1) { d.stage = d.blood ? 3 : 4; d.k = 0; d.path = d.blood ? [[d.x, d.y], HEART, ...VESSEL] : d.path; }
        } else if (d.stage === 3) {
          d.k += dt * 0.5;
          [d.x, d.y] = along(d.path, d.k);
          if (d.k >= 1) { d.life -= dt; if (d.life <= 0) { dots.splice(i, 1); continue; } }
        } else {
          d.life -= dt * 0.25;                                   // settles in the lung, slowly fades
          if (d.life <= 0) { dots.splice(i, 1); continue; }
        }
        ctx.globalAlpha = (d.stage === 0 ? 0.6 * edgeFade(d) : 0.9) * Math.max(0, d.life);
        ctx.fillStyle = d.stage === 3 ? '#F07D6A' : d.stage === 0 ? '#D8CBB0' : '#F0C98A';
        ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (visible && !still) raf = requestAnimationFrame(frame);
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf && !still) raf = requestAnimationFrame(frame); });
    io.observe(cv);
    if (still) {
      // A still picture: dots outside, along the airway and in the lungs, nothing moving.
      for (let i = 0; i < outsideTarget(); i++) dots.push(spawn());
      ctx.fillStyle = '#D8CBB0';
      for (const d of dots) { ctx.globalAlpha = 0.6 * edgeFade(d); ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#F0C98A';
      for (let i = 0; i < Math.min(160, outsideTarget() / 3); i++) { const [x, y] = Math.random() < 0.3 ? along(AIRWAY, Math.random()) : lungPoint(); ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(x, y, 1.2, 0, Math.PI * 2); ctx.fill(); }
    } else raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, []);

  const lit = (i: number) => (stage === i ? 1 : 0.28);
  const max = Math.max(NATIONAL_24H * 1.25, (shown.pm25 ?? 0) * 1.15);
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`;

  return (
    <section className="ab" aria-labelledby="ab-title">
      <div className="ab-grid">
        <div className="ab-head">
          <p className="ab-eyebrow">{comparing ? t.cleanestNote.toUpperCase() : t.eyebrow}</p>
          <h2 id="ab-title">{t.title(name(shown))}</h2>
          <p className="ab-num"><b>{shown.pm25 != null ? fmt(shown.pm25) : '–'}</b><span>µg/m³ PM2.5</span></p>
          {cat && <p className="ab-cat" style={{ background: cat.color, color: cat.ink }}>{T[lang].cats[cat.key]} · AQI {shown.aqi}</p>}
          {shown.pm25Stations != null && <p className="ab-meta">{t.stations(shown.pm25Stations, shown.stations)}</p>}
          {other && other.slug !== city.slug && (
            <button className="ab-btn" aria-pressed={comparing} onClick={() => setComparing((v) => !v)}>{comparing ? t.back : t.compare(name(other))}</button>
          )}
        </div>

        <figure className="ab-body" aria-hidden="true">
          <svg viewBox="0 0 360 460" className="ab-svg">
            <g fill="none" stroke="#C9D0E0" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity="0.55">
              <path d="M214 30C172 30 146 58 144 92C143 102 140 108 132 116C128 120 128 124 134 126L140 128C138 134 140 140 146 142C142 148 144 154 150 156C150 166 156 176 170 178C178 179 184 182 186 192L188 205" />
              <path d="M214 30C252 30 270 60 266 100C263 128 252 150 236 162L232 205" />
              <path d="M188 205C150 212 112 222 100 252L92 460" />
              <path d="M232 205C262 212 296 222 306 252L314 460" />
            </g>
            {/* 1: nose and throat */}
            <g opacity={lit(0)} style={{ transition: 'opacity .6s' }}>
              <polyline points={AIRWAY.map((p) => p.join(',')).join(' ')} fill="none" stroke="#F0C98A" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" opacity="0.35" />
              <circle cx={NOSE[0]} cy={NOSE[1]} r="9" fill="none" stroke="#F0C98A" strokeWidth="1.5" />
            </g>
            {/* 2: lungs, swelling a little with each breath */}
            <g ref={lungs} opacity={lit(1)} style={{ transition: 'opacity .6s' }}>
              <path d="M196 268C160 262 132 296 132 344C132 380 150 392 172 386C190 380 196 360 196 330Z" fill="rgba(240,201,138,.08)" stroke="#F0C98A" strokeWidth="1.5" />
              <path d="M210 268C246 262 274 296 274 344C274 380 256 392 234 386C216 380 210 360 210 330Z" fill="rgba(240,201,138,.08)" stroke="#F0C98A" strokeWidth="1.5" />
              <path d="M202 262L180 290M202 262L226 290" stroke="#F0C98A" strokeWidth="1.5" />
            </g>
            {/* 3: heart and blood */}
            <g opacity={lit(2)} style={{ transition: 'opacity .6s' }}>
              <path d="M205 374C190 362 186 352 192 346C197 341 203 344 205 349C207 344 213 341 218 346C224 352 220 362 205 374Z" fill="rgba(240,125,106,.25)" stroke="#F07D6A" strokeWidth="1.5" />
              <polyline points={VESSEL.map((p) => p.join(',')).join(' ')} fill="none" stroke="#F07D6A" strokeWidth="1.5" strokeDasharray="3 4" />
            </g>
            {[NOSE, [240, 286] as [number, number], [226, 352] as [number, number]].map(([x, y], i) => (
              <g key={i} opacity={stage === i ? 1 : 0.6}>
                <circle cx={x + (i === 0 ? -26 : 34)} cy={y - 14} r="11" fill={stage === i ? '#F4F1EA' : 'none'} stroke="#F4F1EA" strokeWidth="1.2" />
                <text x={x + (i === 0 ? -26 : 34)} y={y - 10} textAnchor="middle" fontSize="12" fontWeight="700" fill={stage === i ? '#0F1830' : '#F4F1EA'} fontFamily="inherit">{i + 1}</text>
              </g>
            ))}
          </svg>
          <canvas ref={canvas} className="ab-canvas" />
        </figure>

        <div className="ab-side">
          <ol className="ab-steps">
            {t.steps.map((s, i) => (
              <li key={s.h} className={stage === i ? 'on' : ''}>
                <button onClick={() => { picked.current = true; setStage(i); }} aria-pressed={stage === i}>
                  <span className="ab-n">{i + 1}</span><span><b>{s.h}</b><span>{s.b}</span></span>
                </button>
              </li>
            ))}
          </ol>
          <p className="ab-src">{t.stepsSrc}</p>

          <div className="ab-bar" role="img" aria-label={`${t.now}: ${shown.pm25 != null ? fmt(shown.pm25) : '–'} µg/m³. ${t.who}: ${WHO_24H} µg/m³. ${t.national}: ${NATIONAL_24H} µg/m³.`}>
            <div className="ab-track"><span className="ab-fill" style={{ width: pct(shown.pm25 ?? 0), background: cat?.color }} /><span className="ab-who" style={{ left: pct(WHO_24H) }} /><span className="ab-nat" style={{ left: pct(NATIONAL_24H) }} /></div>
            <div className="ab-legend">
              <span><b>{t.now}</b> {shown.pm25 != null ? fmt(shown.pm25) : '–'} µg/m³</span>
              <span className="ab-whol"><i /> {t.who}: {WHO_24H} µg/m³</span>
              <span className="ab-whol ab-natl"><i /><span>{t.national}: {NATIONAL_24H} µg/m³ · <a href={NATIONAL_URL} target="_blank" rel="noopener noreferrer">{t.nationalSrc}</a></span></span>
            </div>
            {shown.pm25 != null && <p className="ab-vs">{shown.pm25 > NATIONAL_24H ? t.above : t.below}</p>}
            <p className="ab-small">{t.whoNote}</p>
          </div>

          {cat && adv && (
            <div className="ab-today">
              <p className="ab-todayh">{t.today}</p>
              <p>{T[lang].verdict[cat.key]}</p>
              <dl><div><dt>{t.exercise}</dt><dd>{adv.exercise}</dd></div><div><dt>{t.mask}</dt><dd>{adv.mask}</dd></div></dl>
            </div>
          )}
          <p className="ab-small">{t.dotsNote} {t.disclaimer}</p>
          <p className="ab-small">OpenAQ · World Air Quality Index Project · WHO · US EPA · PP 22/2021</p>
        </div>
      </div>
    </section>
  );
}
