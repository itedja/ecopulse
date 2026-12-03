'use client';
// Before and after, from space. The "after" picture is on top; rubbing it with a finger or the pointer
// wipes it away in soft, liquid patches that show the "before" picture underneath, and the patches slowly
// close again. Buttons show either picture whole, for keyboards and screen readers.
import { useEffect, useRef, useState } from 'react';
import { S, type ForestPair, type Lang } from '@/lib/story';

type Blob = { x: number; y: number; r: number; life: number; seed: number };
type Mode = 'rub' | 'before' | 'after';

export default function ForestReveal({ pair, lang }: { pair: ForestPair; lang: Lang }) {
  const t = S[lang];
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>('rub');
  const modeRef = useRef<Mode>('rub');
  modeRef.current = mode;
  const [loaded, setLoaded] = useState(false);
  const redraw = useRef<(() => void) | null>(null);
  const date = (s: string) => new Date(s + 'T00:00:00Z').toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const before = new Image(), after = new Image();
    before.crossOrigin = after.crossOrigin = 'anonymous';
    let raf = 0, size = 0, ready = 0, swept = false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const mask = document.createElement('canvas');
    const mctx = mask.getContext('2d')!;
    const layer = document.createElement('canvas');
    const lctx = layer.getContext('2d')!;
    const blobs: Blob[] = [];
    let last: { x: number; y: number } | null = null;

    const resize = () => {
      size = cv.clientWidth;
      for (const c of [cv, mask, layer]) { c.width = Math.round(size * dpr); c.height = Math.round(size * dpr); }
      start();
    };
    const add = (x: number, y: number, r: number) => blobs.push({ x, y, r, life: 1, seed: Math.random() * 10 });

    const frame = (time: number) => {
      raf = 0;
      if (ready < 2 || !size) return;
      const S = size * dpr;
      const m = modeRef.current;
      // The liquid mask: each touch leaves a soft patch whose edge wobbles and which slowly heals.
      mctx.clearRect(0, 0, S, S);
      if (m === 'before') { mctx.fillStyle = '#000'; mctx.fillRect(0, 0, S, S); }
      else if (m === 'rub') {
        for (let i = blobs.length - 1; i >= 0; i--) {
          const b = blobs[i];
          b.life -= still ? 0.004 : 0.006;
          if (b.life <= 0) { blobs.splice(i, 1); continue; }
          const wob = still ? 1 : 1 + 0.12 * Math.sin(time / 260 + b.seed);
          const r = b.r * dpr * wob * (0.55 + 0.45 * Math.min(1, b.life * 1.6));
          const g = mctx.createRadialGradient(b.x * dpr, b.y * dpr, r * 0.15, b.x * dpr, b.y * dpr, r);
          const a = Math.min(1, b.life * 1.8);
          g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(0.6, `rgba(0,0,0,${a * 0.85})`); g.addColorStop(1, 'rgba(0,0,0,0)');
          mctx.fillStyle = g; mctx.beginPath(); mctx.arc(b.x * dpr, b.y * dpr, r, 0, Math.PI * 2); mctx.fill();
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(after, 0, 0, S, S);
      if (m !== 'after') {
        lctx.globalCompositeOperation = 'source-over';
        lctx.clearRect(0, 0, S, S);
        lctx.drawImage(before, 0, 0, S, S);
        lctx.globalCompositeOperation = 'destination-in';
        lctx.drawImage(mask, 0, 0);
        ctx.drawImage(layer, 0, 0);
      }
      if (blobs.length && m === 'rub') raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
    redraw.current = start;
    const onLoad = () => { ready++; if (ready === 2) { setLoaded(true); start(); } };
    before.onload = onLoad; after.onload = onLoad;
    before.src = pair.before_url; after.src = pair.after_url;

    const ro = new ResizeObserver(resize); ro.observe(cv);
    resize();

    const pos = (e: PointerEvent) => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const move = (e: PointerEvent) => {
      if (modeRef.current !== 'rub') return;
      if (e.pointerType === 'mouse' || e.buttons || e.pointerType === 'touch' || e.pointerType === 'pen') {
        const p = pos(e);
        // Fill the gap between two quick moves, so a fast stroke still leaves a continuous trail.
        if (last) {
          const dx = p.x - last.x, dy = p.y - last.y, n = Math.min(12, Math.floor(Math.hypot(dx, dy) / 10));
          for (let i = 1; i <= n; i++) add(last.x + (dx * i) / n, last.y + (dy * i) / n, size * 0.09);
        }
        add(p.x, p.y, size * 0.11);
        last = p;
        start();
      }
    };
    const leave = () => { last = null; };
    cv.addEventListener('pointermove', move); cv.addEventListener('pointerdown', move);
    cv.addEventListener('pointerleave', leave); cv.addEventListener('pointerup', leave); cv.addEventListener('pointercancel', leave);

    // Show what the picture does once, the first time it comes into view.
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || swept || still) return;
      swept = true;
      let k = 0;
      const id = setInterval(() => {
        if (ready < 2 || !size) return;
        const f = k / 28;
        add(size * (0.12 + 0.76 * f), size * (0.5 + 0.18 * Math.sin(f * Math.PI * 2)), size * 0.13);
        start();
        if (++k > 28) clearInterval(id);
      }, 45);
    }, { threshold: 0.6 });
    io.observe(cv);

    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); redraw.current = null;
      cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerdown', move);
      cv.removeEventListener('pointerleave', leave); cv.removeEventListener('pointerup', leave); cv.removeEventListener('pointercancel', leave);
    };
  }, [pair.before_url, pair.after_url]);

  // Switching between rub, before and after draws one new frame.
  useEffect(() => { redraw.current?.(); }, [mode]);

  const where = lang === 'id' ? pair.province_id : pair.province_en;
  return (
    <figure className="fv">
      <div className="fv-frame">
        <canvas ref={canvas} className="fv-canvas" role="img"
          aria-label={`${t.fvBefore}: ${date(pair.before_date)}. ${t.fvAfter}: ${date(pair.after_date)}. ${where ?? ''}`} />
        {!loaded && <span className="fv-loading" aria-hidden="true" />}
        <span className="fv-tag fv-tag-after">{mode === 'before' ? t.fvBefore : t.fvAfter} · {date(mode === 'before' ? pair.before_date : pair.after_date)}</span>
        {mode === 'rub' && <span className="fv-hint" aria-hidden="true">{t.fvHint}</span>}
      </div>
      <div className="seg fv-seg" role="group" aria-label={t.fvTitle}>
        <button aria-pressed={mode === 'before'} onClick={() => setMode((m) => (m === 'before' ? 'rub' : 'before'))}>{t.fvBefore} · {date(pair.before_date)}</button>
        <button aria-pressed={mode === 'after'} onClick={() => setMode((m) => (m === 'after' ? 'rub' : 'after'))}>{t.fvAfter} · {date(pair.after_date)}</button>
      </div>
      <figcaption>
        <p>{where ? `${where} · ` : ''}{t.fvArea}. {t.fvAlerts(pair.alert_count.toLocaleString(lang === 'id' ? 'id-ID' : 'en-US'), date(pair.first_detected))}</p>
        <p className="fv-note">{t.fvNote}</p>
        <p className="fv-src">{pair.attribution} · Global Forest Watch</p>
      </figcaption>
    </figure>
  );
}
