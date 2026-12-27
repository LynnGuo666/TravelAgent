import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMapHandlers, normalizeMapkitDirection, normalizeMapkitGeocode, normalizeMapkitPlaces, normalizeMapkitReverse,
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

test('OSM 公交估时的秒与分钟一致，不把驾车路线和里程当成换乘方案', async t => {
  const input = {
    mode: 'transit', provider: 'osm', coordinateSystem: 'WGS-84',
    origin: { lat: 30.25, lng: 120.17 }, destination: { lat: 30.29, lng: 120.2 },
  };
  const payload = { routes: [{ distance: 3400, duration: 600, legs: [{ steps: [{ name: '高速入口' }] }] }] };
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const out = await createMapHandlers().travel_map_directions(input);
  assert.equal(requests.mock.callCount(), 1);
  assert.equal(out.mode, 'transit');
  assert.equal(out.estimated, true);
  assert.equal(out.durationMinutes, 24);
  assert.equal(out.durationSeconds, 24 * 60);
  assert.equal(out.distanceMeters, null);
  assert.deepEqual(out.steps, []);
  const driving = normalizeOsrmRoute(payload, 'driving');
  assert.equal(driving.durationSeconds, 600);
  assert.equal(driving.distanceMeters, 3400);
  assert.equal(driving.steps[0].road, '高速入口');
  const missing = normalizeOsrmRoute({ routes: [{ duration: null }] }, 'transit');
  assert.equal(missing.durationMinutes, null);
  assert.equal(missing.durationSeconds, null);
});
