import test from 'node:test';
import assert from 'node:assert/strict';

import { searchStays } from '../server/mcp-data/stays.mjs';
import { searchAttractions } from '../server/mcp-data/attractions.mjs';
import { searchPlaces } from '../server/mcp-data/places.mjs';
import { searchTransport } from '../server/mcp-data/transport.mjs';

test('searchStays 回显查询（默认不限预算）并统计有价酒店', async () => {
  let captured;
  const providers = {
    searchDidaHotels: async (...args) => {
      captured = args;
      return [
        { id: '1', totalPrice: 300, currency: 'CNY' },
        { id: '2', totalPrice: null, currency: null },
      ];
    },
    providerAvailability: () => ({ dida: { configured: true } }),
  };
  const result = await searchStays({ city: ' 深圳 ', checkInDate: '2026-10-26', stayNights: 2 }, {}, providers);
  assert.deepEqual(captured, ['深圳', '', '2026-10-26', 2, null, 12]);
  assert.deepEqual(result.query, { city: '深圳', area: '', checkInDate: '2026-10-26', stayNights: 2, budget: null, size: 12 });
  assert.equal(result.count, 2);
  assert.equal(result.pricedCount, 1);
  assert.equal(result.configured, true);
});

test('searchStays 透传 size，budget=null 表示不限预算', async () => {
  let captured;
  const providers = {
    searchDidaHotels: async (...args) => { captured = args; return []; },
    providerAvailability: () => ({ dida: { configured: false } }),
  };
  const result = await searchStays({ city: '深圳', checkInDate: '2026-10-26', stayNights: 1, budget: null, size: 30 }, {}, providers);
  assert.deepEqual(captured, ['深圳', '', '2026-10-26', 1, null, 30]);
  assert.equal(result.query.budget, null);
  assert.equal(result.query.size, 30);
});

test('searchStays 拒绝越界 size', async () => {
  const providers = { searchDidaHotels: async () => [], providerAvailability: () => ({ dida: { configured: true } }) };
  await assert.rejects(() => searchStays({ city: '深圳', checkInDate: '2026-10-26', stayNights: 1, size: 31 }, {}, providers), /返回条数无效/);
});

test('searchAttractions 回显查询并统计有价门票', async () => {
  const providers = {
    searchAttractionProducts: async () => [
      { provider: '飞猪 FlyAI', name: '世界之窗', price: 220, currency: 'CNY', bookingUrl: 'https://example.com/a' },
      { provider: '途牛 MCP', name: '世界之窗', price: null, currency: null, bookingUrl: null },
    ],
  };
  const result = await searchAttractions({
    city: '深圳', places: [{ id: 'p1', name: '世界之窗', visitDate: '2026-10-27' }],
  }, {}, providers);
  assert.deepEqual(result.query, { city: '深圳', placeCount: 1 });
  assert.equal(result.count, 2);
  assert.equal(result.pricedCount, 1);
});

test('searchPlaces 带上票务/图片/链接，空字段直接省略', async () => {
  const runner = async () => ({
    status: 0,
    data: { itemList: [
      { id: 'p1', name: '世界之窗', latitude: '22.53', longitude: '113.97', category: '景点', address: '南山区深南大道',
        mainPic: 'https://img.example.com/a.jpg', jumpUrl: 'https://book.example.com/a',
        ticketInfo: { ticketName: '成人票', price: '220', priceDate: '2026-10-27' } },
      { id: 'p2', name: '深圳湾公园', latitude: '22.47', longitude: '113.95', address: '南山区' },
      { id: 'p3', name: '缺坐标', latitude: 'x', longitude: '1' },
    ] },
  });
  const result = await searchPlaces({ city: '深圳' }, {}, runner);
  assert.deepEqual(result.query, { city: '深圳' });
  assert.equal(result.count, 2);
  assert.equal(result.places[0].imageUrl, 'https://img.example.com/a.jpg');
  assert.equal(result.places[0].bookingUrl, 'https://book.example.com/a');
  assert.deepEqual(result.places[0].ticket, { productName: '成人票', price: 220, currency: 'CNY', priceDate: '2026-10-27', priceComplete: false, priceBasis: '地点搜索参考价，须核实游玩日期' });
  assert.equal('imageUrl' in result.places[1], false);
  assert.equal('bookingUrl' in result.places[1], false);
  assert.equal('ticket' in result.places[1], false);
});

test('searchPlaces 拒绝非 https 的图片与链接', async () => {
  const runner = async () => ({
    status: 0,
    data: { itemList: [
      { id: 'p1', name: '某景点', latitude: '22.5', longitude: '113.9',
        mainPic: 'http://img.example.com/a.jpg', jumpUrl: 'javascript:alert(1)' },
    ] },
  });
  const [place] = (await searchPlaces({ city: '深圳' }, {}, runner)).places;
  assert.equal('imageUrl' in place, false);
  assert.equal('bookingUrl' in place, false);
});

test('searchPlaces 把 keyword 传给上游并回显', async () => {
  let args;
  const runner = async (_binary, cliArgs) => { args = cliArgs; return { status: 0, data: { itemList: [] } }; };
  const result = await searchPlaces({ city: '深圳', keyword: ' 博物馆 ' }, {}, runner);
  assert.deepEqual(args, ['search-poi', '--city-name', '深圳', '--keyword', '博物馆']);
  assert.deepEqual(result.query, { city: '深圳', keyword: '博物馆' });
});

function trainOffer(id, trainNumber, departureAt, arrivalAt, totalPrice, trainFlags = []) {
  return { id, provider: '测试', trainNumber, departureAt, arrivalAt, totalPrice, currency: 'CNY',
    priceComplete: true, priceBasis: 'x', stops: 0, trainFlags };
}

function transportProviders(capture = {}) {
  return {
    providerAvailability: () => ({
      flyai: { configured: true, label: '飞猪' },
      tuniu: { configured: false, label: '途牛' },
      duffel: { configured: false, label: 'Duffel' },
      rail12306: { configured: true, label: '12306' },
    }),
    searchFlyaiTransport: async (kind) => kind === 'train'
      ? [trainOffer('flyai-g', 'G100', '2026-10-26T09:00:00', '2026-10-26T12:00:00', 600),
        trainOffer('flyai-d', 'D200', '2026-10-26T10:00:00', '2026-10-26T13:00:00', 400)]
      : [],
    searchRailTickets: async (_from, _to, _day, filters) => {
      capture.railFilters = filters;
      return [trainOffer('rail-g', 'G300', '2026-10-26T08:00:00', '2026-10-26T11:00:00', 500, ['复兴号'])];
    },
  };
}

test('searchTransport 支持 returnDate、火车筛选、优先级排序', async () => {
  const capture = {};
  const out = await searchTransport({
    originCity: '深圳', destination: '北京', startDate: '2026-10-26', returnDate: '2026-10-30',
    trainFilterFlags: 'G', earliestStartTime: 8, latestStartTime: 12,
    priorities: { trains: ['rail12306'] },
  }, {}, transportProviders(capture));
  assert.equal(out.returnDate, '2026-10-30');
  assert.equal(out.query.days, 5);
  assert.deepEqual(capture.railFilters, {
    trainFilterFlags: 'G', naming: 'legacy', upstreamFlags: 'G', clientOnly: false,
    earliestStartTime: 8, latestStartTime: 12, middleStation: '', showWZ: false, includeTransfers: true,
  });
  assert.deepEqual(out.outboundTrains.map(item => item.trainNumber), ['G300']); // 12306 成功，不回退飞猪/途牛
  assert.equal(out.outboundTrains[0].priorityRank, 0);
});

test('searchTransport 只给 returnDate 也能推算天数', async () => {
  const out = await searchTransport({
    originCity: '深圳', destination: '北京', startDate: '2026-10-26', returnDate: '2026-10-28',
  }, {}, transportProviders());
  assert.equal(out.query.days, 3);
});

test('searchTransport 拒绝早于出发日的返程日与非法时间范围', async () => {
  const base = { originCity: '深圳', destination: '北京', startDate: '2026-10-26' };
  await assert.rejects(() => searchTransport({ ...base, returnDate: '2026-10-25' }, {}, transportProviders()), /返程日期/);
  await assert.rejects(() => searchTransport({ ...base, days: 2, earliestStartTime: 12, latestStartTime: 8 }, {}, transportProviders()), /出发时间范围无效/);
  await assert.rejects(() => searchTransport({ ...base, days: 2, trainFilterFlags: 'Q' }, {}, transportProviders()), /车次筛选条件无效/);
  await assert.rejects(() => searchTransport({ ...base, days: 2, sortBy: 'seats' }, {}, transportProviders()), /排序方式无效/);
});

test('searchTransport 按 sortBy=price 排序且无价报价排最后', async () => {
  const providers = transportProviders();
  providers.searchRailTickets = async () => [
    trainOffer('rail-a', 'G1', '2026-10-26T08:00:00', '2026-10-26T11:00:00', 800),
    { ...trainOffer('rail-none', 'G2', '2026-10-26T09:00:00', '2026-10-26T12:00:00', 1), totalPrice: null, currency: null },
    trainOffer('rail-b', 'G3', '2026-10-26T10:00:00', '2026-10-26T13:00:00', 500),
  ];
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, sortBy: 'price' }, {}, providers);
  assert.deepEqual(out.outboundTrains.map(item => item.id), ['rail-b', 'rail-a', 'rail-none']);
});

function allProviders(overrides = {}) {
  return {
    providerAvailability: () => ({
      flyai: { configured: true, label: '飞猪' },
      tuniu: { configured: true, label: '途牛' },
      duffel: { configured: true, label: 'Duffel' },
      rail12306: { configured: true, label: '12306' },
    }),
    searchFlyaiTransport: async () => [],
    searchTuniuTransport: async () => [],
    searchDuffelFlights: async () => [],
    searchRailTickets: async () => [],
    ...overrides,
  };
}

test('searchTransport travelTypes=[train] 不再触发航班查询', async () => {
  let flights = 0, rail = 0;
  const providers = allProviders({
    searchFlyaiTransport: async kind => { if (kind === 'flight') flights += 1; return []; },
    searchTuniuTransport: async kind => { if (kind === 'flight') flights += 1; return []; },
    searchDuffelFlights: async () => { flights += 1; return []; },
    searchRailTickets: async () => {
      rail += 1;
      return [trainOffer('rail-g', 'G300', '2026-10-26T08:00:00', '2026-10-26T11:00:00', 500)];
    },
  });
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, travelTypes: ['train'] }, {}, providers);
  assert.equal(flights, 0);
  assert.equal(rail, 2); // 去返各一次
  assert.equal(out.outboundFlights.length + out.returnFlights.length, 0);
  assert.equal(out.outboundTrains.length, 1);
  assert.deepEqual(out.query.travelTypes, ['train']);
  assert.equal(typeof out.timings['rail12306.train'].outbound.elapsedMs, 'number');
  assert.equal(out.timings['rail12306.train'].outbound.count, 1);
});

test('searchTransport travelTypes=[flight] 不再查火车', async () => {
  let rail = 0;
  const providers = allProviders({ searchRailTickets: async () => { rail += 1; return []; } });
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, travelTypes: ['flight'] }, {}, providers);
  assert.equal(rail, 0);
  assert.equal(out.outboundTrains.length + out.returnTrains.length, 0);
  assert.deepEqual(out.query.travelTypes, ['flight']);
});

test('searchTransport 拒绝空或未知的 travelTypes', async () => {
  const base = { originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1 };
  await assert.rejects(() => searchTransport({ ...base, travelTypes: [] }, {}, transportProviders()), /交通类型无效/);
  await assert.rejects(() => searchTransport({ ...base, travelTypes: ['bus'] }, {}, transportProviders()), /交通类型无效/);
});

test('searchTransport 新规 X 字头只做客户端过滤，并放宽 12306 条数', async () => {
  const capture = {};
  const out = await searchTransport({
    originCity: '深圳', destination: '北京', startDate: '2027-01-10', days: 1,
    travelTypes: ['train'], trainFilterFlags: 'X',
  }, {}, transportProviders(capture));
  assert.equal(out.query.trainNaming, 'next');
  assert.deepEqual(capture.railFilters, {
    trainFilterFlags: 'X', naming: 'next', upstreamFlags: '', clientOnly: true,
    earliestStartTime: null, latestStartTime: null, middleStation: '', showWZ: false, includeTransfers: true,
  });
});

test('12306 成功时不查飞猪/途牛的火车', async () => {
  let flyaiTrain = 0, tuniuTrain = 0;
  const providers = allProviders({
    searchRailTickets: async () => [trainOffer('rail-1', 'G1', '2026-10-26T08:00:00', '2026-10-26T11:00:00', 500)],
    searchFlyaiTransport: async kind => { if (kind === 'train') flyaiTrain += 1; return []; },
    searchTuniuTransport: async kind => { if (kind === 'train') tuniuTrain += 1; return []; },
  });
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, travelTypes: ['train'] }, {}, providers);
  assert.equal(flyaiTrain, 0);
  assert.equal(tuniuTrain, 0);
  assert.equal(out.outboundTrains[0].sourceId, 'rail12306');
});

test('12306 失败时才回退飞猪/途牛，且保留失败状态', async () => {
  let fallbackCalls = 0;
  const providers = allProviders({
    searchRailTickets: async () => { throw new Error('12306 挂了'); },
    searchFlyaiTransport: async kind => {
      if (kind === 'train') fallbackCalls += 1;
      return kind === 'train' ? [trainOffer('flyai-t', 'G100', '2026-10-26T09:00:00', '2026-10-26T12:00:00', 600)] : [];
    },
    searchTuniuTransport: async kind => {
      if (kind === 'train') fallbackCalls += 1;
      return kind === 'train' ? [trainOffer('tuniu-t', 'D200', '2026-10-26T10:00:00', '2026-10-26T13:00:00', 400)] : [];
    },
  });
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, travelTypes: ['train'] }, {}, providers);
  assert.equal(fallbackCalls, 4); // 2 个平台 × 去返
  assert.deepEqual(new Set(out.outboundTrains.map(item => item.sourceId)), new Set(['flyai', 'tuniu']));
  assert.equal(out.providerStatus.rail12306.error, true);
  assert.ok(out.warnings.some(item => item.includes('已回退飞猪/途牛')));
  assert.equal(out.timings['flyai.train'].outbound.count, 1);
});

test('12306 未配置时直接回退，不产生 rail 调用', async () => {
  let railCalls = 0, tuniuCalls = 0;
  const providers = allProviders({
    providerAvailability: () => ({
      flyai: { configured: true, label: '飞猪' },
      tuniu: { configured: true, label: '途牛' },
      duffel: { configured: true, label: 'Duffel' },
      rail12306: { configured: false, label: '12306' },
    }),
    searchRailTickets: async () => { railCalls += 1; return []; },
    searchFlyaiTransport: async kind => kind === 'train'
      ? [trainOffer('flyai-t', 'G1', '2026-10-26T09:00:00', '2026-10-26T12:00:00', 600)]
      : [],
    searchTuniuTransport: async kind => { if (kind === 'train') tuniuCalls += 1; return []; },
  });
  const out = await searchTransport({ originCity: '深圳', destination: '北京', startDate: '2026-10-26', days: 1, travelTypes: ['train'] }, {}, providers);
  assert.equal(railCalls, 0);
  assert.equal(tuniuCalls, 2);
  assert.equal(out.providerStatus.rail12306.configured, false);
  assert.ok(out.warnings.some(item => item.includes('已回退飞猪/途牛')));
});
