'use client';
// "The air you breathe": dots whose number is proportional to the measured PM2.5 in the reader's city,
// drifting with the current wind forecast. A finger or pointer pushes them aside. It is an illustration
// of a real number, and says so. It stops when off screen, and stands still for people who ask for less motion.
import { useEffect, useRef, useState } from 'react';
import { category } from '@/lib/aqi';
import { particleCount, particlesCapped, drift, compass, PER_UGM3, type StoryCity, type Wind, type Lang, S } from '@/lib/story';
import { T } from '@/lib/i18n';

type P = { x: number; y: number; vx: number; vy: number; r: number; a: number; life: number };

function lowEndDevice(): boolean {
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 2;
}

export default function AirParticles({ city, other, winds, lang }: { city: StoryCity; other: StoryCity | null; winds: Map<string, Wind>; lang: Lang }) {
  const t = S[lang];
  const canvas = useRef<HTMLCanvasElement>(null);
  const [comparing, setComparing] = useState(false);
  const shown = comparing && other ? other : city;
  // One scale for both cities on this page, so the two can be compared by eye. Slower phones get a
  // smaller scale for both, which keeps the comparison true.
  const scale = useRef(PER_UGM3);
  const target = useRef(0);
  const cat = category(shown.aqi);
  const wind = winds.get(shown.slug);
  const d = drift(wind);
  const capped = particlesCapped(shown.pm25, scale.current);

  useEffect(() => { if (lowEndDevice()) scale.current = PER_UGM3 / 2; }, []);
  useEffect(() => { target.current = particleCount(shown.pm25, scale.current); }, [shown.pm25]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let w = 0, h = 0, raf = 0, visible = true;
    const parts: P[] = [];
    const pointer = { x: -9999, y: -9999, on: false };
    const spawn = (anywhere: boolean): P => ({
      x: Math.random() * w, y: Math.random() * h, vx: 0, vy: 0, r: 2.5 + Math.random() * 5.5, a: 0.18 + Math.random() * 0.32,
      life: anywhere ? 1 : 0,
    });
    // One soft, blurred speck of dust, drawn once and reused: haze rather than sharp stars.
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 64;
    const sctx = sprite.getContext('2d')!;
    const g = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(214, 196, 160, 1)'); g.addColorStop(0.35, 'rgba(196, 176, 140, 0.55)'); g.addColorStop(1, 'rgba(180, 160, 128, 0)');
    sctx.fillStyle = g; sctx.fillRect(0, 0, 64, 64);
    const resize = () => {
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // After a rotation or window resize, scatter any dots left outside the new edges back inside,
      // instead of letting them pile up along one side.
      for (const p of parts) {
        if (p.x < -4 || p.x > w + 4) p.x = Math.random() * w;
        if (p.y < -4 || p.y > h + 4) p.y = Math.random() * h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(cv);

    const frame = () => {
      raf = 0;
      // Move toward the target count gently, so a change reads as the air getting thicker or thinner.
      const goal = target.current;
      if (parts.length < goal) for (let i = 0; i < Math.min(60, goal - parts.length); i++) parts.push(spawn(parts.length === 0));
      ctx.clearRect(0, 0, w, h);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (i >= goal) { p.life -= 0.04; if (p.life <= 0) { parts.splice(i, 1); continue; } }
        else if (p.life < 1) p.life = Math.min(1, p.life + 0.03);
        if (!still) {
          const dx = p.x - pointer.x, dy = p.y - pointer.y, dist2 = dx * dx + dy * dy;
          if (pointer.on && dist2 < 110 * 110) { const f = (1 - Math.sqrt(dist2) / 110) * 2.4; const dd = Math.sqrt(dist2) || 1; p.vx += (dx / dd) * f; p.vy += (dy / dd) * f; }
          p.vx = p.vx * 0.9 + (d.dx + (Math.random() - 0.5) * 0.5) * 0.1 * (0.5 + p.r / 8);
          p.vy = p.vy * 0.9 + (d.dy + (Math.random() - 0.5) * 0.5) * 0.1 * (0.5 + p.r / 8);
          p.x += p.vx; p.y += p.vy;
          if (p.x < -4) p.x = w + 4; else if (p.x > w + 4) p.x = -4;
          if (p.y < -4) p.y = h + 4; else if (p.y > h + 4) p.y = -4;
        }
        // Fade in over the top of the section, so the haze rises out of the map instead of starting on a line.
        ctx.globalAlpha = p.a * p.life * Math.min(1, Math.max(0, p.y / 180));
        ctx.drawImage(sprite, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
      }
      ctx.globalAlpha = 1;
      if (!still && visible) raf = requestAnimationFrame(frame);
      else if (still && parts.length !== goal) raf = requestAnimationFrame(frame);   // settle once, then stop
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); });
    io.observe(cv);
    const onVis = () => { visible = document.visibilityState === 'visible'; if (visible) start(); };
    document.addEventListener('visibilitychange', onVis);

    const pos = (e: PointerEvent) => { const b = cv.getBoundingClientRect(); pointer.x = e.clientX - b.left; pointer.y = e.clientY - b.top; pointer.on = true; start(); };
    const off = () => { pointer.on = false; pointer.x = pointer.y = -9999; };
    cv.addEventListener('pointermove', pos); cv.addEventListener('pointerdown', pos);
    cv.addEventListener('pointerleave', off); cv.addEventListener('pointerup', off); cv.addEventListener('pointercancel', off);
    const kick = setInterval(start, 400);   // the target count may change while idle
    start();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); clearInterval(kick);
      document.removeEventListener('visibilitychange', onVis);
      cv.removeEventListener('pointermove', pos); cv.removeEventListener('pointerdown', pos);
      cv.removeEventListener('pointerleave', off); cv.removeEventListener('pointerup', off); cv.removeEventListener('pointercancel', off);
    };
    // The wind only changes with new data; restart then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.dx, d.dy]);

  const name = (c: StoryCity) => (lang === 'id' ? c.name_id : c.name_en);
  const fmt = (n: number) => n.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 1 });

  return (
    <section className="ap" aria-labelledby="ap-title">
      <canvas ref={canvas} className="ap-canvas" aria-hidden="true" />
      <div className="ap-text">
        <p className="ap-eyebrow">{comparing ? t.cleanestNote.toUpperCase() : t.touch}</p>
        <h2 id="ap-title">{t.airTitle(name(shown))}</h2>
        <p className="ap-num"><b>{shown.pm25 != null ? fmt(shown.pm25) : '–'}</b><span>µg/m³ PM2.5</span></p>
        {cat && <p className="ap-cat" style={{ background: cat.color, color: cat.ink }}>{T[lang].cats[cat.key]} · AQI {shown.aqi}</p>}
        <p className="ap-meta">
          {shown.pm25Stations != null && t.stations(shown.pm25Stations, shown.stations)}
          {wind && <> · {t.windNote(compass(wind.fromDeg + 180, lang), fmt(wind.speedKmh))}</>}
        </p>
        {other && other.slug !== city.slug && (
          <button className="ap-btn" onClick={() => setComparing((v) => !v)} aria-pressed={comparing}>
            {comparing ? t.compareOff : t.compare(name(other))}
          </button>
        )}
        <p className="ap-note">{t.airNote}{capped ? ` ${t.airCapped}` : ''}</p>
        <p className="ap-src">OpenAQ · World Air Quality Index Project · Open-Meteo</p>
      </div>
    </section>
  );
}
