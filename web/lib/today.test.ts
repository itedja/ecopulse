import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDay, addDays, partOfDay, morningAvg, judge, resolve, tally, type Snapshot, type Logged } from './today';

const TZ = 'Asia/Jakarta';
// 15-minute readings for one local morning (WIB = UTC+7), 06:00–08:45.
function morning(day: string, pm: number): Snapshot[] {
  const out: Snapshot[] = [];
  for (let m = 0; m < 180; m += 15) {
    const h = 6 + Math.floor(m / 60), mm = m % 60;
    const utc = new Date(`${day}T${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+07:00`);
    out.push({ computed_at: utc.toISOString(), pm25_ugm3: pm });
  }
  return out;
}

test('local day and day arithmetic follow the city time zone', () => {
  assert.equal(localDay(new Date('2026-12-03T18:30:00Z'), TZ), '2026-12-04');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});

test('greeting follows the local hour', () => {
  assert.equal(partOfDay(new Date('2026-12-04T00:00:00Z'), TZ), 'morning');   // 07:00 WIB
  assert.equal(partOfDay(new Date('2026-12-04T05:00:00Z'), TZ), 'midday');    // 12:00
  assert.equal(partOfDay(new Date('2026-12-04T09:00:00Z'), TZ), 'afternoon'); // 16:00
  assert.equal(partOfDay(new Date('2026-12-04T14:00:00Z'), TZ), 'evening');   // 21:00
});

test('morning average uses only 06:00–09:00 local readings, and needs enough of them', () => {
  const snaps = [...morning('2026-12-04', 40), { computed_at: '2026-12-04T03:00:00Z', pm25_ugm3: 999 }]; // 10:00 WIB, ignored
  assert.equal(morningAvg(snaps, '2026-12-04', TZ), 40);
  assert.equal(morningAvg(snaps.slice(0, 3), '2026-12-04', TZ), null);
  assert.equal(morningAvg([...morning('2026-12-04', 40)].map((s) => ({ ...s, pm25_ugm3: '40.0' })), '2026-12-04', TZ), 40);
  assert.equal(morningAvg([...morning('2026-12-04', 0)], '2026-12-04', TZ), null); // broken sensors
});

test('a change under 5% counts as the same', () => {
  assert.equal(judge(100, 96), 'same');
  assert.equal(judge(100, 94), 'cleaner');
  assert.equal(judge(100, 106), 'dirtier');
});

test('a guess waits until 09:00 the next morning, then is scored from real readings', () => {
  const g = { slug: 'jakarta', day: '2026-12-04', pick: 'cleaner' as const };
  const snaps = [...morning('2026-12-04', 80), ...morning('2026-12-05', 60)];
  assert.deepEqual(resolve(g, snaps, TZ, new Date('2026-12-05T01:30:00Z')), { state: 'pending' }); // 08:30 WIB
  assert.deepEqual(resolve(g, snaps, TZ, new Date('2026-12-05T02:05:00Z')), { state: 'done', outcome: 'right', before: 80, after: 60 });
  assert.equal((resolve({ ...g, pick: 'dirtier' }, snaps, TZ, new Date('2026-12-05T03:00:00Z')) as { outcome: string }).outcome, 'wrong');
  assert.deepEqual(resolve(g, morning('2026-12-04', 80), TZ, new Date('2026-12-05T03:00:00Z')), { state: 'unknown' });
});

test('tally counts the last 7 scored guesses and skips "about the same"', () => {
  const mk = (outcome: Logged['outcome']): Logged => ({ slug: 'jakarta', day: '2026-12-01', pick: 'cleaner', outcome, before: 1, after: 1 });
  const log = [mk('wrong'), mk('right'), mk('same'), mk('right'), mk('right'), mk('wrong'), mk('right'), mk('right'), mk('same')];
  assert.deepEqual(tally(log), { right: 5, total: 7 });
});
