import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spread, lossShare, cloudShare, utmDef, attribution } from './forest-views.ts';

test('places are kept apart so the pairs show different areas', () => {
  const rows = [{ grid_lat: -1, grid_lon: 113 }, { grid_lat: -1.05, grid_lon: 113.05 }, { grid_lat: -2, grid_lon: 114 }];
  assert.equal(spread(rows, 25, 5).length, 2);
});

test('a pair only counts when forest was there and is now clearly gone', () => {
  const before = new Float32Array([0.8, 0.8, 0.8, 0.8, 0.2]);
  const after = new Float32Array([0.8, 0.1, 0.2, 0.8, 0.1]);
  const r = lossShare(before, after);
  assert.equal(r.forestBefore, 0.8);
  assert.equal(r.loss, 0.4);
  assert.deepEqual(lossShare(new Float32Array([NaN]), new Float32Array([0.1])), { forestBefore: 0, loss: 0 });
});

test('cloud, shadow and missing pixels count as unusable', () => {
  assert.equal(cloudShare([4, 4, 5, 9]), 0.25);
  assert.equal(cloudShare([0, 3, 8, 10]), 1);
  assert.equal(cloudShare([]), 1);
});

test('UTM zones north and south of the equator', () => {
  assert.equal(utmDef(32750), '+proj=utm +zone=50 +south +datum=WGS84 +units=m +no_defs');
  assert.equal(utmDef(32648), '+proj=utm +zone=48 +datum=WGS84 +units=m +no_defs');
});

test('the Copernicus credit names the year of each image', () => {
  assert.equal(attribution('2025-06-01', '2026-11-20'), 'Contains modified Copernicus Sentinel data 2025, 2026');
  assert.equal(attribution('2026-02-01', '2026-11-20'), 'Contains modified Copernicus Sentinel data 2026');
});
