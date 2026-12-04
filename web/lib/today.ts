// "Hari ini": the daily home page. Pure helpers for the morning guess and the greeting, plus wording.
// The guess is scored only from real city readings (city_aq_snapshots, every 15 minutes): the average
// PM2.5 from 06:00 to 09:00 local time one morning, against the same hours the next morning.

export type Pick = 'cleaner' | 'dirtier';
export type Outcome = 'right' | 'wrong' | 'same';
export type Guess = { slug: string; day: string; pick: Pick };
export type Logged = Guess & { outcome: Outcome; before: number; after: number };
export type Snapshot = { computed_at: string; pm25_ugm3: number | string | null };

export const MORNING_FROM = 6;   // 06:00 local, inclusive
export const MORNING_TO = 9;     // 09:00 local, exclusive
export const MIN_READINGS = 4;   // at least an hour's worth of 15-minute readings
export const SAME_BAND = 0.05;   // within 5% counts as "about the same" and is not scored

export function localDay(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function localHour(d: Date, tz: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tz }).format(d)) % 24;
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export type PartOfDay = 'morning' | 'midday' | 'afternoon' | 'evening';
export function partOfDay(d: Date, tz: string): PartOfDay {
  const h = localHour(d, tz);
  if (h >= 4 && h < 11) return 'morning';
  if (h >= 11 && h < 15) return 'midday';
  if (h >= 15 && h < 18) return 'afternoon';
  return 'evening';
}

// Average PM2.5 for one local morning, or null when there are too few readings to be fair.
export function morningAvg(snaps: Snapshot[], day: string, tz: string): number | null {
  const vals: number[] = [];
  for (const s of snaps) {
    if (s.pm25_ugm3 == null) continue;
    const v = Number(s.pm25_ugm3);
    if (!Number.isFinite(v) || v <= 0) continue;
    const at = new Date(s.computed_at);
    if (localDay(at, tz) !== day) continue;
    const h = localHour(at, tz);
    if (h < MORNING_FROM || h >= MORNING_TO) continue;
    vals.push(v);
  }
  if (vals.length < MIN_READINGS) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

// Which way the air moved between two mornings.
export function judge(before: number, after: number): Pick | 'same' {
  if (before <= 0) return after > before ? 'dirtier' : 'same';
  const change = (after - before) / before;
  if (Math.abs(change) < SAME_BAND) return 'same';
  return after < before ? 'cleaner' : 'dirtier';
}

// The result of a guess, once the next morning is over.
export function resolve(g: Guess, snaps: Snapshot[], tz: string, now: Date):
  { state: 'pending' } | { state: 'unknown' } | { state: 'done'; outcome: Outcome; before: number; after: number } {
  const next = addDays(g.day, 1);
  const today = localDay(now, tz);
  if (today < next || (today === next && localHour(now, tz) < MORNING_TO)) return { state: 'pending' };
  const before = morningAvg(snaps, g.day, tz);
  const after = morningAvg(snaps, next, tz);
  if (before == null || after == null) return { state: 'unknown' };
  const moved = judge(before, after);
  const outcome: Outcome = moved === 'same' ? 'same' : moved === g.pick ? 'right' : 'wrong';
  return { state: 'done', outcome, before, after };
}

// Right answers among the last 7 scored guesses ("about the same" days are not scored).
export function tally(log: Logged[]): { right: number; total: number } {
  const scored = log.filter((l) => l.outcome !== 'same').slice(-7);
  return { right: scored.filter((l) => l.outcome === 'right').length, total: scored.length };
}

export const W = {
  id: {
    title: 'Hari ini',
    when: { morning: 'Pagi ini', midday: 'Siang ini', afternoon: 'Sore ini', evening: 'Malam ini' } as Record<PartOfDay, string>,
    at: 'di',
    nav: { today: 'Hari ini', map: 'Peta', aksi: 'Aksi' },
    now: 'Sekarang',
    pm: 'PM2.5',
    best: 'Waktu terbaik untuk keluar',
    bestNone: 'Prakiraan belum tersedia untuk kota ini.',
    tomorrow: 'Besok',
    goodNow: 'Udara sedang baik sekarang.',
    smokeTitle: (n: number) => `Asap: ${n} titik api di hulu angin`,
    smokeLine: (dir: string, kmh: number, km: number | null) => `Angin dari ${dir}, ${kmh} km/jam${km != null ? ` · terdekat ${km} km` : ''}`,
    openMap: 'Lihat di peta',
    guessTag: 'Tebakan hari ini · 10 detik',
    guessQ: (city: string) => `Besok pagi, udara ${city} lebih bersih atau lebih kotor dari pagi ini?`,
    cleaner: 'Lebih bersih', dirtier: 'Lebih kotor',
    saved: 'Tersimpan. Jawabannya muncul besok setelah 09:00.',
    savedPrev: 'Jawabannya muncul hari ini setelah 09:00.',
    guessQPrev: (city: string) => `Tebakanmu kemarin: pagi ini, udara ${city} lebih bersih atau lebih kotor dari kemarin pagi?`,
    rule: 'Dinilai dari rata-rata PM2.5 kota pukul 06:00–09:00, dibandingkan dengan pagi sebelumnya. Selisih di bawah 5% dianggap sama.',
    result: { right: 'Tebakan kemarin: benar', wrong: 'Tebakan kemarin: meleset', same: 'Tebakan kemarin: hampir sama, tidak dihitung' } as Record<Outcome, string>,
    resultLine: (before: number, after: number) => `PM2.5 pagi: ${fmt(before, 'id')} → ${fmt(after, 'id')} µg/m³`,
    tally: (r: number, t: number) => `Benar ${r} dari ${t} tebakan terakhir`,
    unknown: 'Tebakan kemarin tidak bisa dinilai: data stasiun pagi itu kurang.',
    places: 'Tempat tersimpan',
    save: (c: string) => `Simpan ${c}`,
    unsave: (c: string) => `Hapus ${c}`,
    placesNone: 'Simpan kota yang sering kamu cek agar tinggal satu ketuk.',
    placesNote: 'Disimpan di perangkatmu saja.',
    doneTitle: 'Selesai untuk hari ini',
    doneLine: 'Sampai besok pagi. Jawaban tebakanmu menunggu.',
    oneMore: 'Satu hal lagi',
    oneMoreLine: 'Jawab tebakan hari ini, lalu selesai.',
    loading: 'Memuat…',
    noData: 'Belum ada bacaan terbaru untuk kota ini.',
    source: 'OpenAQ · WAQI',
    updated: (m: number) => (m < 1 ? 'baru saja' : `${m} menit lalu`),
    notAdvice: 'Panduan umum, bukan nasihat medis.',
  },
  en: {
    title: 'Today',
    when: { morning: 'This morning', midday: 'This midday', afternoon: 'This afternoon', evening: 'Tonight' } as Record<PartOfDay, string>,
    at: 'in',
    nav: { today: 'Today', map: 'Map', aksi: 'Aksi' },
    now: 'Now',
    pm: 'PM2.5',
    best: 'Best time to go out',
    bestNone: 'No forecast for this city yet.',
    tomorrow: 'Tomorrow',
    goodNow: 'The air is good right now.',
    smokeTitle: (n: number) => `Smoke: ${n} fire${n === 1 ? '' : 's'} upwind`,
    smokeLine: (dir: string, kmh: number, km: number | null) => `Wind from ${dir}, ${kmh} km/h${km != null ? ` · nearest ${km} km` : ''}`,
    openMap: 'See on the map',
    guessTag: "Today's guess · 10 seconds",
    guessQ: (city: string) => `Tomorrow morning, will ${city}'s air be cleaner or dirtier than this morning?`,
    cleaner: 'Cleaner', dirtier: 'Dirtier',
    saved: 'Saved. The answer appears tomorrow after 09:00.',
    savedPrev: 'The answer appears today after 09:00.',
    guessQPrev: (city: string) => `Your guess yesterday: this morning, is ${city}'s air cleaner or dirtier than yesterday morning?`,
    rule: "Scored from the city's average PM2.5 between 06:00 and 09:00, against the morning before. A change under 5% counts as the same.",
    result: { right: "Yesterday's guess: right", wrong: "Yesterday's guess: missed", same: "Yesterday's guess: about the same, not scored" } as Record<Outcome, string>,
    resultLine: (before: number, after: number) => `Morning PM2.5: ${fmt(before, 'en')} → ${fmt(after, 'en')} µg/m³`,
    tally: (r: number, t: number) => `Right ${r} of your last ${t} guesses`,
    unknown: "Yesterday's guess couldn't be scored: too few station readings that morning.",
    places: 'Saved places',
    save: (c: string) => `Save ${c}`,
    unsave: (c: string) => `Remove ${c}`,
    placesNone: 'Save the cities you check often so they are one tap away.',
    placesNote: 'Kept on this device only.',
    doneTitle: "That's it for today",
    doneLine: 'See you tomorrow morning. Your answer will be waiting.',
    oneMore: 'One more thing',
    oneMoreLine: "Answer today's guess, then you're done.",
    loading: 'Loading…',
    noData: 'No recent reading for this city yet.',
    source: 'OpenAQ · WAQI',
    updated: (m: number) => (m < 1 ? 'just now' : `${m} min ago`),
    notAdvice: 'General guidance, not medical advice.',
  },
};

export function fmt(v: number, lang: 'id' | 'en'): string {
  return v.toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', { maximumFractionDigits: 1 });
}
