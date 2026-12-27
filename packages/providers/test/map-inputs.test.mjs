import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapHandlers } from '../server/mcp-data/map.mjs';
import { callLocalTool, tools } from '../server/tools.mjs';

const wgs = 'WGS-84';
const gcj = 'GCJ-02';
const origin = { lat: 30.25, lng: 120.17 };
const destination = { lat: 30.29, lng: 120.2 };
const route = { mode: 'walking', origin, destination };
const tagged = (p, coordinateSystem) => ({ ...p, coordinateSystem });

function mock({ fail = [], disabled = [], order = ['amap', 'mapkit', 'osm'], mapkitSystem = gcj } = {}) {
  const calls = [];
  function provider(id, coordinateSystem) {
    const call = async () => {
      calls.push(id);
      if (fail.includes(id)) throw new Error('测试失败');
      return { provider: id, coordinateSystem, result: {}, distanceKm: 1.5 };
    };
    return { available: () => true, reverseGeocode: call, directions: call };
  }
  const handlers = createMapHandlers({
    amap: provider('amap', gcj),
    mapkit: provider('mapkit', mapkitSystem),
    osm: provider('osm', wgs),
  }, { disabled, priorities: { map: order.filter(id => !disabled.includes(id)) } });
  return { calls, reverse: handlers.travel_map_reverse_geocode, plan: handlers.travel_map_directions };
}

test('MCP 向 Agent 声明反查、整条路线和每个点的坐标系', () => {
  const fields = name => tools.find(tool => tool.name === name).inputSchema.properties;
  const route = fields('travel_map_directions');
  const reverse = fields('travel_map_reverse_geocode');
  for (const point of [reverse, route, route.origin.properties, route.destination.properties, route.waypoints.items.properties]) {
    assert.deepEqual(point.coordinateSystem.enum, [gcj, wgs]);
  }
});

test('杭州的 WGS-84 反查和路线只走 OSM，不将其提交给高德或当地 MapKit', async () => {
  const { calls, reverse, plan } = mock();
  const found = await reverse(tagged(origin, wgs));
  assert.equal(found.inputCoordinateSystem, wgs);
  const trip = await plan({ ...route, origin: tagged(origin, wgs), destination: tagged(destination, wgs) });
  assert.equal(trip.inputCoordinateSystem, wgs);
  assert.equal(trip.fallbackFrom, undefined);
  assert.deepEqual(calls, ['osm', 'osm']);
});

test('GCJ-02 跳过排在前面的 OSM，同制式回退仍按优先级', async () => {
  const { calls, reverse, plan } = mock({ order: ['osm', 'amap', 'mapkit'], fail: ['amap'] });
  const found = await reverse(tagged(origin, gcj));
  const trip = await plan({ ...route, coordinateSystem: gcj });
  for (const result of [found, trip]) {
    assert.equal(result.provider, 'Apple MapKit');
    assert.equal(result.fallbackFrom, 'amap');
    assert.equal(result.inputCoordinateSystem, gcj);
  }
  assert.deepEqual(calls, ['amap', 'mapkit', 'amap', 'mapkit']);
});

test('同制式来源均失败时不能回退到另一制式，也不能恢复禁用项', async () => {
  const { calls, reverse, plan } = mock({ disabled: ['mapkit'], fail: ['amap'] });
  await assert.rejects(reverse(tagged(origin, gcj)), /重新定位/);
  await assert.rejects(plan({ ...route, coordinateSystem: gcj }), /重新定位/);
  assert.deepEqual(calls, ['amap', 'amap']);
  const restricted = mock({ disabled: ['osm'] });
  await assert.rejects(restricted.reverse(tagged(origin, wgs)), /WGS-84/);
  await assert.rejects(restricted.plan({ ...route, coordinateSystem: wgs }), /WGS-84/);
  assert.deepEqual(restricted.calls, []);
});

test('指定来源与输入制式冲突或制式不受支持时不发起查询', async () => {
  const { calls, reverse, plan } = mock();
  await assert.rejects(reverse({ ...origin, provider: 'amap', coordinateSystem: wgs }), /坐标系/);
  await assert.rejects(plan({ ...route, provider: 'osm', coordinateSystem: gcj }), /坐标系/);
  for (const bad of ['BD-09', '', false, null, []]) {
    await assert.rejects(reverse(tagged(origin, bad)), /坐标系/);
    await assert.rejects(plan({ ...route, coordinateSystem: bad }), /坐标系/);
  }
  assert.deepEqual(calls, []);
});

test('制式只标一部分或起点、终点、途经点与全程制式冲突均拒绝', async () => {
  const { calls, plan } = mock();
  for (const input of [
    { origin: tagged(origin, wgs) },
    { origin: tagged(origin, gcj), destination: tagged(destination, wgs) },
    { coordinateSystem: gcj, destination: tagged(destination, wgs) },
    { coordinateSystem: gcj, waypoints: [tagged(origin, wgs)] },
    { origin: tagged(origin, gcj), destination: tagged(destination, gcj), waypoints: [origin] },
  ]) await assert.rejects(plan({ ...route, mode: 'driving', ...input }), /坐标系/);
  assert.deepEqual(calls, []);
});

test('途经点不被裁掉或按未途经规划，限高德支持的驾车模式', async () => {
  const { calls, plan } = mock();
  const via = { ...route, mode: 'driving', coordinateSystem: gcj, waypoints: [origin] };
  await plan(via);
  for (const mode of ['walking', 'bicycling', 'transit']) await assert.rejects(plan({ ...via, mode }), /途经点/);
  await assert.rejects(plan({ ...via, waypoints: Array(17).fill(origin) }), /途经点/);
  await assert.rejects(plan({ ...via, waypoints: 'bad' }), /途经点/);
  await assert.rejects(plan({ ...via, coordinateSystem: wgs }), /途经点/);
  assert.deepEqual(calls, ['amap']);
});

test('不带标记的历史调用仍可按原有顺序回退，明确提示未确认输入坐标系', async () => {
  const { calls, plan, reverse } = mock({ fail: ['mapkit', 'amap'] });
  for (const result of [await plan(route), await reverse(origin)]) {
    assert.equal(result.inputCoordinateSystem, null);
    assert.equal(result.coordinateSystem, wgs);
    assert.match(result.warnings.join(' '), /坐标系未确认/);
  }
  assert.deepEqual(calls, ['amap', 'mapkit', 'osm', 'amap', 'mapkit', 'osm']);
});

test('Apple 地图助手标明境外 WGS-84 时兼容境外路线，制式异常的结果不交付', async () => {
  const overseas = { lat: 48.86, lng: 2.3 };
  const { plan, reverse, calls } = mock({ mapkitSystem: wgs });
  await plan({ ...route, origin: overseas, destination: { ...overseas, lng: 2.29 }, coordinateSystem: wgs });
  await reverse(tagged(overseas, wgs));
  assert.deepEqual(calls, ['mapkit', 'mapkit']);
  const wrong = mock({ mapkitSystem: gcj });
  const out = await wrong.reverse(tagged(overseas, wgs));
  assert.equal(out.provider, 'osm');
  assert.match(out.fallbackError, /坐标系/);
});

test('反查结果中的街道坐标和周边 POI 单独传递时仍带有原始制式', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: '1',
    regeocode: {
      addressComponent: { streetNumber: { location: '120.17,30.25' } },
      pois: [{ name: '公园', location: '120.2,30.29' }, { name: '未定位', location: ',' }],
    },
  }));
  const input = { ...origin, provider: 'amap', coordinateSystem: gcj };
  const out = await callLocalTool('travel_map_reverse_geocode', input, { amap: 'fixture-only' });
  assert.equal(out.components.location.coordinateSystem, gcj);
  assert.equal(out.pois[0].coordinateSystem, gcj);
  assert.equal(out.pois[1].coordinateSystem, undefined);
});
