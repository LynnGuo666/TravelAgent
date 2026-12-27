import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviders } from '../index.mjs';
import { resolvePolicy } from '../server/source-policy.mjs';
import { searchTransport } from '../server/mcp-data/transport.mjs';
import { searchAttractions } from '../server/mcp-data/attractions.mjs';
import { searchAttractionProducts } from '../server/providers/ota.mjs';
import { createMapHandlers } from '../server/mcp-data/map.mjs';

function settings(disabled = [], order = {}) {
  return { disabled, priorities: {
    trains: ['rail12306', 'flyai', 'tuniu'],
    flights: ['flyai', 'tuniu', 'duffel'],
    attractions: ['flyai', 'tuniu'],
    map: ['amap', 'mapkit', 'osm'],
    ...order,
  } };
}

test('默认策略保留本机行为，拒绝错误来源、重复来源和排序缺项', () => {
  assert.equal(resolvePolicy(settings()), undefined);
  assert.deepEqual(resolvePolicy(settings(['trip'])).priorities, {});
  assert.throws(() => resolvePolicy(settings(['unknown'])), /禁用列表/);
  assert.throws(() => resolvePolicy(settings(['dida', 'dida'])), /禁用列表/);
  assert.throws(() => resolvePolicy(settings([], { map: ['amap', 'osm'] })), /优先级/);
  assert.throws(() => resolvePolicy(settings([], { attractions: ['flyai', 'flyai'] })), /优先级/);
});

const request = { originCity: '北京', destination: '上海', startDate: '2027-01-05' };
const ticket = day => ({
  id: 'seat', trainNumber: 'G1', totalPrice: 100, currency: 'CNY',
  departureAt: day + 'T09:00:00', arrivalAt: day + 'T13:00:00',
});

function transport(calls, unavailable = []) {
  const lookup = (id, day) => {
    calls.push(id);
    return [ticket(day)];
  };
  return {
    providerAvailability: () => Object.fromEntries(['rail12306', 'flyai', 'tuniu', 'duffel']
      .map(id => [id, { label: id, configured: !unavailable.includes(id) }])),
    searchRailTickets: (_from, _to, day) => lookup('rail12306', day),
    searchTuniuTransport: (_kind, _from, _to, day) => lookup('tuniu', day),
    searchFlyaiTransport: (_kind, _from, _to, day) => lookup('flyai', day),
    searchDuffelFlights: (_from, _to, day) => lookup('duffel', day),
  };
}

test('优先途牛时只为失败的返程回退 12306，模型传入的顺序不能覆盖管理端', async () => {
  const policy = resolvePolicy(settings([], { trains: ['tuniu', 'rail12306', 'flyai'] }));
  const calls = [];
  const providers = transport(calls);
  providers.searchTuniuTransport = (_kind, from, _to, day) => {
    calls.push('tuniu-' + from);
    if (from === '上海') throw new Error('暂时不可用');
    return [ticket(day)];
  };
  const result = await searchTransport({ ...request, travelTypes: ['train'], days: 2,
    priorities: { trains: ['flyai'] } }, {}, providers, policy);
  assert.deepEqual(calls, ['tuniu-北京', 'tuniu-上海', 'rail12306']);
  assert.equal(result.outboundTrains[0].sourceId, 'tuniu');
  assert.equal(result.returnTrains[0].sourceId, 'rail12306');
  assert.ok(result.warnings.some(text => text.includes('返程')));
});

test('火车跳过禁用和未配置来源，显式选择禁用来源不能恢复调用或误判无票', async () => {
  const calls = [];
  const providers = transport(calls, ['flyai']);
  const policy = resolvePolicy(settings(['rail12306']));
  const input = { ...request, travelTypes: ['train'] };
  const result = await searchTransport(input, {}, providers, policy);
  assert.equal(result.outboundTrains[0].sourceId, 'tuniu');
  const blocked = await searchTransport({ ...input, sources: ['rail12306'] }, {}, providers, policy);
  assert.deepEqual(calls, ['tuniu']);
  assert.equal(blocked.ok, false);
  assert.match(blocked.warnings.join(' '), /已禁用.*不能推断为无票/);
});

test('航班按启用来源排序，Duffel 仍需启用、配置且由本次请求明确指定', async () => {
  const calls = [];
  const providers = transport(calls);
  const order = { flights: ['duffel', 'tuniu', 'flyai'] };
  const policy = resolvePolicy(settings([], order));
  const input = { ...request, travelTypes: ['flight'], priorities: { flights: ['flyai'] } };
  const result = await searchTransport(input, {}, providers, policy);
  assert.deepEqual(result.outboundFlights.map(offer => offer.sourceId), ['tuniu', 'flyai']);
  const explicit = { ...input, sources: ['flyai', 'duffel'] };
  await searchTransport(explicit, {}, providers, resolvePolicy(settings(['duffel'], order)));
  await searchTransport(explicit, {}, transport(calls, ['duffel']), policy);
  const confirmed = await searchTransport(explicit, {}, providers, policy);
  assert.deepEqual(confirmed.outboundFlights.map(offer => offer.sourceId), ['duffel', 'flyai']);
  assert.deepEqual(calls, ['tuniu', 'flyai', 'flyai', 'flyai', 'duffel', 'flyai']);
});

const attraction = { city: '杭州', places: [{ id: 'park', name: '示例公园', visitDate: '2027-01-05' }] };
test('飞猪禁用后不启动飞猪 CLI，途牛未配置时不会提交门票查询', async () => {
  const calls = [];
  const policy = resolvePolicy(settings(['flyai']));
  const providers = {
    providerAvailability: () => ({ flyai: { configured: true }, tuniu: { configured: true } }),
    searchAttractionProducts: (city, places, sources) => searchAttractionProducts(city, places, async binary => {
      calls.push(binary);
      return { tickets: [{ resName: '成人票', startPrice: 40 }] };
    }, true, sources),
  };
  const result = await searchAttractions(attraction, {}, providers, policy);
  assert.equal(result.offers[0].sourceId, 'tuniu');
  providers.providerAvailability = () => ({ flyai: { configured: true }, tuniu: { configured: false } });
  const blocked = await searchAttractions(attraction, {}, providers, policy);
  assert.equal(blocked.ok, false);
  assert.match(blocked.warnings[0], /不能推断为无票/);
  assert.deepEqual(calls, ['tuniu']);
});

test('门票按服务端优先级排序后再截断，不漏掉优先来源', async () => {
  const policy = resolvePolicy(settings([], { attractions: ['tuniu', 'flyai'] }));
  const providers = {
    providerAvailability: () => ({ flyai: { configured: true }, tuniu: { configured: true } }),
    searchAttractionProducts: (_city, _places, sources) => {
      assert.deepEqual(sources, ['tuniu', 'flyai']);
      const offer = { name: '示例公园', price: 20 };
      return [...Array(60).fill({ ...offer, provider: '飞猪' }), { ...offer, provider: '途牛' }];
    },
  };
  const result = await searchAttractions({ ...attraction, priorities: { attractions: ['flyai'] } }, {}, providers, policy);
  assert.equal(result.count, 60);
  assert.equal(result.offers[0].provider, '途牛');
});

const route = { mode: 'walking', origin: { lat: 30, lng: 120 }, destination: { lat: 30.1, lng: 120.1 } };
test('所有地图工具按自定义顺序回退并完全跳过被禁用的 MapKit', async () => {
  const calls = [];
  const mock = provider => {
    const lookup = async () => {
      calls.push(provider);
      if (provider === 'osm') throw new Error('未响应');
      return { provider };
    };
    return { available: () => assert.fail('禁用来源不可被探测'), geocode: lookup, reverseGeocode: lookup,
      searchPlaces: lookup, directions: lookup };
  };
  const handlers = createMapHandlers({ amap: mock('amap'), osm: mock('osm'), mapkit: mock('mapkit') },
    resolvePolicy(settings(['mapkit'], { map: ['osm', 'mapkit', 'amap'] })));
  for (const [name, input] of [
    ['travel_map_geocode', { address: '杭州' }], ['travel_map_reverse_geocode', route.origin],
    ['travel_map_search_places', { query: '博物馆' }], ['travel_map_directions', route],
  ]) {
    const result = await handlers[name](input);
    assert.equal(result.fallbackFrom, 'osm');
    assert.equal(result.provider, 'amap');
    await assert.rejects(handlers[name]({ ...input, provider: 'mapkit' }), /禁用/);
  }
  assert.deepEqual(calls, Array(4).fill(['osm', 'amap']).flat());
});

test('公交或途经点缺少受支持的地图来源时不会偷偷启用高德，也不返回忽略途经点的路线', async () => {
  const handlers = createMapHandlers({ mapkit: { available: () => true }, osm: {} }, resolvePolicy(settings(['amap'])));
  await assert.rejects(handlers.travel_map_directions({ ...route, waypoints: [route.origin] }), /没有已启用/);
  const onlyMapKit = createMapHandlers({ mapkit: { available: () => true } }, resolvePolicy(settings(['amap', 'osm'])));
  await assert.rejects(onlyMapKit.travel_map_directions({ ...route, mode: 'transit' }), /没有已启用/);
});

test('工具集隔离策略和提示，模型参数或宿主修改原配置均不能恢复已禁用的单来源查询', async () => {
  const policy = settings(['trip', 'dida', 'flyai', 'amap']);
  const local = createProviders({ baseUrl: null, policy });
  const byName = name => local.find(tool => tool.name === name);
  policy.disabled.length = 0;
  for (const name of ['travel_trip_discover', 'travel_trip_search', 'travel_search_stays', 'travel_search_places']) {
    const tool = byName(name);
    assert.match(tool.description, /已禁用/);
    const result = await tool.execute({ policy: settings(), disabled: [], provider: 'auto' });
    assert.equal(result.ok, false);
    assert.equal(result.available, false);
    assert.match(result.warnings[0], /已禁用.*不能据此判断/);
    assert.ok(Number.isFinite(Date.parse(result.queriedAt)));
  }
  const scope = byName('travel_map_geocode');
  assert.deepEqual(scope.inputSchema.properties.provider.enum, ['auto', 'mapkit', 'osm']);
  scope.inputSchema.properties.provider.enum.push('amap');
  await assert.rejects(scope.execute({ address: '杭州', provider: 'amap', policy: settings() }), /已禁用/);
  assert.deepEqual(byName('travel_search_transport').inputSchema.properties.sources.items.enum, ['rail12306', 'tuniu', 'duffel']);
  const isolated = createProviders({ baseUrl: null });
  assert.ok(isolated.find(t => t.name === 'travel_search_transport').inputSchema.properties.sources.items.enum.includes('flyai'));
  assert.doesNotMatch(isolated.find(t => t.name === 'travel_trip_discover').description, /已禁用/);
});

test('在公共接口禁用全部来源时模型强制指定也不会触发任何请求或报告无库存', async () => {
  const policy = settings(['flyai', 'tuniu', 'rail12306', 'duffel', 'dida', 'mapkit', 'amap', 'osm', 'trip']);
  const local = createProviders({ baseUrl: null, policy });
  const byName = name => local.find(tool => tool.name === name);
  const offers = await byName('travel_search_transport').execute({ ...request, sources: ['rail12306', 'duffel'], policy: settings() });
  assert.equal(offers.ok, false);
  assert.deepEqual(offers.timings, {});
  assert.match(offers.warnings.join(' '), /不能推断为无票/);
  const tickets = await byName('travel_search_attractions').execute({ ...attraction, priorities: { attractions: ['flyai'] } });
  assert.equal(tickets.ok, false);
  await assert.rejects(byName('travel_map_directions').execute(route), /没有已启用/);
});

test('远程网关不执行自定义策略，默认值仍可连接', () => {
  const remote = policy => createProviders({ baseUrl: 'https://gateway.example.invalid', policy });
  assert.equal(remote(settings()).length, 10);
  assert.throws(() => remote(settings(['trip'])), /远程.*不支持自定义来源策略/);
  assert.throws(() => remote(settings([], { attractions: ['tuniu', 'flyai'] })), /远程.*不支持自定义来源策略/);
});
