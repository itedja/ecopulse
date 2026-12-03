import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimmedBounds, particleCount, particlesCapped, drift, compass, pickCity, cleanest, S, type StoryCity } from './story';

test('the camera box ignores stray points and never zooms closer than about 40 km', () => {
  const pts: [number, number][] = Array.from({ length: 20 }, (_, i) => [110 + i * 0.1, -2 + i * 0.05]);
  pts.push([140, 5]);   // one far-away detection
  const b = trimmedBounds(pts)!;
  assert.ok(b[1][0] < 113, 'stray point is trimmed');
  const one = trimmedBounds([[106.8, -6.2]])!;
  assert.ok(one[1][0] - one[0][0] >= 0.349 && one[1][1] - one[0][1] >= 0.349);
  assert.equal(trimmedBounds([]), null);
});

test('dots are proportional to PM2.5 on one scale, with a cap that the page admits to', () => {
  assert.equal(particleCount(10), 300);
  assert.equal(particleCount(50), 1500);
  assert.equal(particleCount(50) / particleCount(10), 5);
  assert.equal(particleCount(500), 4000);
  assert.equal(particlesCapped(500), true);
  assert.equal(particlesCapped(50), false);
  assert.equal(particleCount(null), 0);
  assert.equal(particleCount(-3), 0);
});

test('dots drift away from where the wind comes from', () => {
  const fromNorth = drift({ speedKmh: 10, fromDeg: 0 });
  assert.ok(fromNorth.dy > 0 && Math.abs(fromNorth.dx) < 1e-9, 'wind from the north pushes south (down)');
  const fromWest = drift({ speedKmh: 10, fromDeg: 270 });
  assert.ok(fromWest.dx > 0, 'wind from the west pushes east (right)');
  assert.equal(compass(225, 'en'), 'south-west');
  assert.equal(compass(-10, 'id'), 'utara');
});

test('the reader’s saved city is used, otherwise Jakarta; cleanest needs a station', () => {
  const c = (slug: string, pm25: number | null, stations = 2): StoryCity => ({ slug, name_en: slug, name_id: slug, lon: 0, lat: 0, aqi: 50, pm25, pm25Stations: 1, stations, computedAt: '' });
  const list = [c('jakarta', 40), c('bandung', 20), c('medan', null), c('palu', 5, 0)];
  assert.equal(pickCity(list, 'bandung')!.slug, 'bandung');
  assert.equal(pickCity(list, 'medan')!.slug, 'jakarta');
  assert.equal(pickCity(list, null)!.slug, 'jakarta');
  assert.equal(cleanest(list)!.slug, 'bandung');
});

test('both languages carry the same wording, and the forest note makes no accusation', () => {
  assert.deepEqual(Object.keys(S.id).sort(), Object.keys(S.en).sort());
  assert.match(S.en.fvNote, /do not show why, or whether the clearing was allowed/);
  assert.match(S.en.airNote, /^Illustration\./);
});
