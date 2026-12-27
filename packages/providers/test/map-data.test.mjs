import test from 'node:test';
import assert from 'node:assert/strict';

import { createMapHandlers, normalizeMapkitDirection } from '../server/mcp-data/map.mjs';
const origin = { lat: 22.5431, lng: 114.0579 };
const destination = { lat: 22.5997, lng: 113.9136 };

function amapProvider(overrides = {}) {
  return {
    geocode: async (address, cityName) => ({
      provider: '高德', coordinateSystem: 'GCJ-02', count: 1,
      places: [{ formattedAddress: address, city: cityName, lat: 22.5, lng: 114 }],
    }),
    reverseGeocode: async () => ({ provider: '高德', coordinateSystem: 'GCJ-02', address: '测试地址', components: {}, count: 0, pois: [] }),
    searchPlaces: async (query, cityName, limit) => ({
      provider: '高德', coordinateSystem: 'GCJ-02', count: 1,
      places: [{ name: query, city: cityName, limit, lat: 22.5, lng: 114 }],
    }),
    directions: async (mode, from, to, options) => ({
      provider: '高德', coordinateSystem: 'GCJ-02', mode,
      distanceMeters: 1000, durationMinutes: 10, city: options.city,
    }),
    ...overrides,
  };
}

function mapkitProvider(overrides = {}) {
  return {
    available: () => true,
    directions: async () => ({
      distanceKm: 2.5, durationMinutes: 12, stepCount: 1,
      steps: [{ instruction: '沿深南大道向东', distanceMeters: 2500 }],
      coordinateSystem: 'GCJ-02（中国区）',
    }),
    geocode: async ({ address }) => ({
      address, count: 1,
      results: [{ name: '深圳大学', latitude: 22.5333, longitude: 113.9333, administrativeArea: '广东省', locality: '深圳市', country: '中国' }],
      coordinateSystem: 'GCJ-02（中国区）',
    }),
    reverseGeocode: async ({ latitude, longitude }) => ({
      result: {
        name: '深圳大学', country: '中国', administrativeArea: '广东省', locality: '深圳市',
        subLocality: '南山区', thoroughfare: '南海大道', subThoroughfare: '3688号',
        latitude, longitude,
      },
      coordinateSystem: 'GCJ-02（中国区）',
    }),
    searchPlaces: async ({ query }) => ({
      query, count: 1,
      results: [{ name: query, latitude: 22.5333, longitude: 113.9333, address: '广东省深圳市南山区', category: 'MKPOICategoryUniversity' }],
      coordinateSystem: 'GCJ-02（中国区）',
    }),
    ...overrides,
  };
}

test('auto 驾车优先 MapKit', async () => {
  let amapCalls = 0;
  let mapkitCalls = 0;
  const handlers = createMapHandlers({
    amap: amapProvider({ directions: async () => { amapCalls += 1; return {}; } }),
    mapkit: mapkitProvider({ directions: async () => { mapkitCalls += 1; return { distanceKm: 2.5, durationMinutes: 12, steps: [] }; } }),
  });
  const out = await handlers.travel_map_directions({ mode: 'driving', origin, destination }, {});
  assert.equal(mapkitCalls, 1);
  assert.equal(amapCalls, 0);
  assert.equal(out.provider, 'Apple MapKit');
  assert.equal(out.distanceMeters, 2500);
});

test('auto 公交强制走高德并带 city', async () => {
  let mapkitCalls = 0;
  const handlers = createMapHandlers({
    amap: amapProvider(),
    mapkit: mapkitProvider({ directions: async () => { mapkitCalls += 1; return {}; } }),
  });
  const out = await handlers.travel_map_directions({ mode: 'transit', origin, destination, city: '深圳' }, {});
  assert.equal(mapkitCalls, 0);
  assert.equal(out.provider, '高德');
  assert.equal(out.mode, 'transit');
  assert.equal(out.city, '深圳');
});

test('auto 驾车 MapKit 失败时回退高德', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider(),
    mapkit: mapkitProvider({ directions: async () => { throw new Error('MapKit 无数据'); } }),
  });
  const out = await handlers.travel_map_directions({ mode: 'driving', origin, destination }, {});
  assert.equal(out.provider, '高德');
  assert.equal(out.fallbackFrom, 'mapkit');
  assert.match(out.mapkitError, /无数据/);
});

test('provider=mapkit 不支持公交，provider=amap 跳过 MapKit', async () => {
  let mapkitCalls = 0;
  const handlers = createMapHandlers({
    amap: amapProvider(),
    mapkit: mapkitProvider({ directions: async () => { mapkitCalls += 1; return {}; } }),
  });
  await assert.rejects(() => handlers.travel_map_directions({ mode: 'transit', origin, destination, city: '深圳', provider: 'mapkit' }, {}), /MapKit 不支持公交/);
  const out = await handlers.travel_map_directions({ mode: 'driving', origin, destination, provider: 'amap' }, {});
  assert.equal(out.provider, '高德');
  assert.equal(mapkitCalls, 0);
});

test('MapKit 未构建时 auto 驾车回退高德', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider(),
    mapkit: mapkitProvider({ available: () => false }),
  });
  const out = await handlers.travel_map_directions({ mode: 'driving', origin, destination }, {});
  assert.equal(out.provider, '高德');
});

test('geocode / search / reverse 参数校验', async () => {
  const handlers = createMapHandlers({ amap: amapProvider(), mapkit: mapkitProvider() });
  const geo = await handlers.travel_map_geocode({ address: ' 深圳大学 ', city: '深圳' }, {});
  assert.equal(geo.ok, true);
  assert.equal(geo.places[0].formattedAddress, '深圳大学');

  const search = await handlers.travel_map_search_places({ query: '世界之窗' }, {});
  assert.equal(search.places[0].limit, 10);
  await assert.rejects(() => handlers.travel_map_search_places({ query: '世界之窗', limit: 26 }, {}), /返回条数无效/);
  await assert.rejects(() => handlers.travel_map_reverse_geocode({ lat: 91, lng: 114 }, {}), /纬度无效/);
  await assert.rejects(() => handlers.travel_map_directions({ mode: 'flying', origin, destination }, {}), /路线类型无效/);
  await assert.rejects(() => handlers.travel_map_directions({ mode: 'driving', origin, destination, provider: 'google' }, {}), /路线供应商无效/);
});

test('normalizeMapkitDirection 把 km 转米', () => {
  const result = normalizeMapkitDirection({ coordinateSystem: 'GCJ-02（中国区）', distanceKm: 3.2, durationMinutes: 15, steps: [{ instruction: 'x', distanceMeters: 3200 }] }, 'driving');
  assert.equal(result.distanceMeters, 3200);
  assert.equal(result.coordinateSystem, 'GCJ-02');
  assert.equal(result.steps[0].distanceMeters, 3200);
});

test('geocode：高德成功时不碰 MapKit', async () => {
  let mapkitCalls = 0;
  const handlers = createMapHandlers({
    amap: amapProvider(),
    mapkit: mapkitProvider({ geocode: async () => { mapkitCalls += 1; return {}; } }),
  });
  const out = await handlers.travel_map_geocode({ address: '深圳大学' }, {});
  assert.equal(out.provider, '高德');
  assert.equal(mapkitCalls, 0);
  assert.equal(out.fallbackFrom, undefined);
});

test('geocode：高德 Key 失效时回退 MapKit', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider({ geocode: async () => { throw new Error('高德查询失败：USER_KEY_RECYCLED（infocode=10013）'); } }),
    mapkit: mapkitProvider(),
  });
  const out = await handlers.travel_map_geocode({ address: '深圳大学' }, {});
  assert.equal(out.provider, 'Apple MapKit');
  assert.equal(out.count, 1);
  assert.equal(out.places[0].lat, 22.5333);
  assert.equal(out.places[0].city, '深圳市');
  assert.match(out.fallbackFrom, /amap/);
  assert.match(out.fallbackError, /10013/);
});

test('geocode：provider=amap 时不回退，直接抛错', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider({ geocode: async () => { throw new Error('高德挂了'); } }),
    mapkit: mapkitProvider(),
  });
  await assert.rejects(() => handlers.travel_map_geocode({ address: '深圳大学', provider: 'amap' }, {}), /高德挂了/);
});

test('geocode：provider=mapkit 时不碰高德', async () => {
  let amapCalls = 0;
  const handlers = createMapHandlers({
    amap: amapProvider({ geocode: async () => { amapCalls += 1; return {}; } }),
    mapkit: mapkitProvider(),
  });
  const out = await handlers.travel_map_geocode({ address: '深圳大学', provider: 'mapkit' }, {});
  assert.equal(out.provider, 'Apple MapKit');
  assert.equal(amapCalls, 0);
});

test('reverse_geocode：高德失败回退 MapKit 并补齐 components', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider({ reverseGeocode: async () => { throw new Error('高德配额不足'); } }),
    mapkit: mapkitProvider(),
  });
  const out = await handlers.travel_map_reverse_geocode({ lat: 22.5333, lng: 113.9333 }, {});
  assert.equal(out.provider, 'Apple MapKit');
  assert.equal(out.components.province, '广东省');
  assert.equal(out.components.city, '深圳市');
  assert.equal(out.components.district, '南山区');
  assert.equal(out.components.street, '南海大道');
  assert.deepEqual(out.components.location, { lat: 22.5333, lng: 113.9333 });
});

test('search_places：高德失败回退 MapKit 并带上城市前缀', async () => {
  let captured;
  const handlers = createMapHandlers({
    amap: amapProvider({ searchPlaces: async () => { throw new Error('高德挂了'); } }),
    mapkit: mapkitProvider({ searchPlaces: async args => { captured = args; return { results: [{ name: '深圳博物馆', latitude: 22.54, longitude: 114.06 }] }; } }),
  });
  const out = await handlers.travel_map_search_places({ query: '博物馆', city: '深圳', limit: 5 }, {});
  assert.equal(captured.query, '深圳 博物馆');
  assert.equal(captured.limit, 5);
  assert.equal(out.places[0].tel, null);
  assert.equal(out.places[0].rating, null);
});

test('MapKit 未构建时 auto 仍然把高德错误带出来', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider({ geocode: async () => { throw new Error('高德挂了'); } }),
    mapkit: mapkitProvider({ available: () => false }),
  });
  await assert.rejects(() => handlers.travel_map_geocode({ address: '深圳大学' }, {}), /高德：高德挂了/);
});

test('两个都失败时两条原因都要出现', async () => {
  const handlers = createMapHandlers({
    amap: amapProvider({ geocode: async () => { throw new Error('高德挂了'); } }),
    mapkit: mapkitProvider({ geocode: async () => { throw new Error('MKErrorDomain 5'); } }),
  });
  await assert.rejects(() => handlers.travel_map_geocode({ address: '深圳大学' }, {}), error => {
    assert.match(error.message, /高德：高德挂了/);
    assert.match(error.message, /MapKit：MKErrorDomain 5/);
    return true;
  });
});
