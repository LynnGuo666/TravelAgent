import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMapkitDirection, normalizeMapkitGeocode, normalizeMapkitPlaces, normalizeMapkitReverse,
} from '../server/mcp-data/map.mjs';
import { normalizePhotonGeocode, normalizeOsrmRoute } from '../server/providers/osm.mjs';

test('地图位置不把 null、空白、布尔、数组、越界值当有效坐标，零度经纬线仍有效', () => {
  const pairs = [[null, null], [null, 32], [116, ''], ['   ', 35], [true, 1], [[2], 3],
    [116, 91], [-181, 53], [Infinity, 10], [0, -41], ['120.3', '0']];
  const features = pairs.map(coordinates => ({ geometry: { coordinates } }));
  const results = pairs.map(([longitude, latitude]) => ({ latitude, longitude }));
  for (const parsed of [
    normalizePhotonGeocode({ features }, '地点'),
    normalizeMapkitGeocode({ results }, '地点'),
    normalizeMapkitPlaces({ results }, '地点'),
  ]) {
    assert.deepEqual(parsed.places.map(p => [p.lng, p.lat]), [[0, -41], [120.3, 0]]);
  }
  const empty = normalizeMapkitReverse({ result: results[0] });
  assert.equal(empty.components.location, undefined);
});

test('按 Apple 地图助手报告的制式标记地域结果，不对未知结果补造制式', () => {
  for (const [note, expected] of [['WGS-84', 'WGS-84'], ['GCJ-02（中国区）', 'GCJ-02'], ['未提供', null], [undefined, null]]) {
    const result = { name: '站点', latitude: 38, longitude: -80 };
    const raw = { coordinateSystem: note, result, results: [result] };
    for (const parsed of [
      normalizeMapkitGeocode(raw, '地点'), normalizeMapkitPlaces(raw, '地点'),
      normalizeMapkitReverse(raw), normalizeMapkitDirection(raw, 'walking'),
    ]) assert.equal(parsed.coordinateSystem, expected);
  }
});

test('路线距离和耗时缺失时不承诺 0 米或 0 分钟', () => {
  const apple = normalizeMapkitDirection({ distanceKm: null, durationMinutes: '' }, 'walking');
  const osm = normalizeOsrmRoute({ routes: [{ distance: '', duration: null }] }, 'walking');
  for (const route of [apple, osm]) {
    assert.equal(route.distanceMeters, null);
    assert.equal(route.durationMinutes, null);
  }
});
