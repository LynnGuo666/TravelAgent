import assert from 'node:assert/strict';
import test from 'node:test';
import { createProviders } from '../index.mjs';
import { searchTransport } from '../server/mcp-data/transport.mjs';
import { callOtaMcp } from '../server/ota/run-cli.mjs';

const day = '2027-01-08';
const base = { originCity: '深圳', destination: '成都', startDate: day, oneWay: true, travelTypes: ['flight'] };
const query = { ...base, airlineCode: 'ca', arriveBy: '23:59', flightMode: 'both' };
const availability = () => ({
  tuniu: { configured: true, label: '途牛' }, flyai: { configured: true, label: '飞猪' },
  duffel: { configured: true, label: 'Duffel' }, rail12306: { configured: true, label: '12306' },
});
const sources = overrides => ({ providerAvailability: availability, ...overrides });
const direct = (flightNumber, dep = '07:55', arr = '10:25', fare = 650) => ({
  id: flightNumber, flightNumber, departureAt: day + 'T' + dep + ':00', arrivalAt: day + 'T' + arr + ':00',
  origin: '宝安', destination: '天府', stops: 0, totalPrice: fare, currency: 'CNY', priceComplete: true,
  flightSegments: [{ flightNumber, marketingCarrierCode: flightNumber.slice(0, 2) }],
});
const transit = number => ({
  ...direct('CA3639 · ' + number, '08:50', '17:00', 420), priceComplete: false, stops: 1,
  flightSegments: [{ flightNumber: 'CA3639' }, { flightNumber: number }],
});
const first = [direct('CA4330'), ...Array.from({ length: 9 }, (_, i) => direct('ZH940' + i))];

test('指定航司时分时补查，过滤跨日和混合航司，保留真实中转与跨时段唯一的完整报价', async () => {
  const calls = [];
  const result = await searchTransport(query, {}, sources({
    searchTuniuTransport: async (_, from, to, date, filters) => {
      assert.deepEqual([from, to, date], ['深圳', '成都', day]);
      calls.push(filters);
      if (filters.flightMode === 'transfer') return [];
      if (filters.startHour === undefined) return first;
      if (filters.startHour === 0) return [{ ...first[0], id: 'different-position' }];
      if (filters.startHour === 9) return [direct('CA4312', '10:00', '12:45', 850)];
      if (filters.startHour === 12) return [direct('CA4326', '13:30', '16:20', 1010)];
      if (filters.startHour === 18) return [direct('CA4324', '20:30', '23:15', 900)];
      return [direct('CA4336', '21:00', '23:45', 850), { ...direct('CA4458'), arrivalAt: '2027-01-09T01:40:00' }];
    },
    searchFlyaiTransport: async (_, _from, _to, _day, filters) => filters.flightMode === 'transfer'
      ? [transit('CA2702'), transit('ZH2222'), transit(''), { ...direct('CA1000'), stops: 1 }] : [],
  }));
  assert.equal(calls.length, 7);
  assert.equal(result.query.airlineCode, 'CA');
  assert.equal(result.query.flightMode, 'both');
  assert.deepEqual(result.outboundFlights.map(o => o.flightNumber), ['CA4330', 'CA3639 · CA2702', 'CA4312', 'CA4326', 'CA4324', 'CA4336']);
  assert.equal(result.summary.outboundFlights.lowestCompletePrice, 650);
  assert.equal(result.summary.outboundFlights.completeCount, 5);
  assert.ok(result.warnings.some(w => /部分航班/.test(w)));
});

test('常规查价不增加调用，单一航司班次不足十条时不盲目扫描；直飞排除经停和转机', async () => {
  let n = 0;
  const adapters = sources({ searchTuniuTransport: async () => ++n === 1 ? first :
    [direct('CA4330'), transit('CA2702'), { ...direct('CA4336'), stops: 1 }] });
  assert.equal((await searchTransport(base, {}, adapters)).outboundFlights.length, 10);
  const result = await searchTransport({ ...query, flightMode: 'direct' }, {}, adapters);
  assert.equal(n, 2);
  assert.deepEqual(result.outboundFlights.map(x => x.flightNumber), ['CA4330']);
});

test('中转只接受供应商返回的多航段，小时上下界精确过滤；付费来源仅显式查一次', async () => {
  const seen = [];
  const result = await searchTransport({ ...query, sources: ['flyai', 'duffel'], flightMode: 'transfer',
    earliestStartTime: 8.5, latestStartTime: 9.5 }, {}, sources({
    searchFlyaiTransport: async (_, _f, _t, _d, filters) => {
      seen.push(filters);
      return [direct('CA4330'), transit('CA2702'), { ...transit('CA2701'), departureAt: day + 'T09:30:00' }];
    },
    searchDuffelFlights: async () => { seen.push('duffel'); return [transit('MU2702')]; },
  }));
  assert.deepEqual(seen, [{ startHour: 8, endHour: 9, flightMode: 'transfer' }, 'duffel']);
  assert.deepEqual(result.outboundFlights.map(x => x.flightNumber), ['CA3639 · CA2702']);
});

test('来源受限后停止向该来源补查，保留其他来源和已成功的时段，不把失败当无航班', async () => {
  let a = 0, b = 0;
  const result = await searchTransport(query, {}, sources({
    searchFlyaiTransport: async () => { a++; throw Object.assign(new Error('拒绝'), { code: 'OTA_RESTRICTED' }); },
    searchTuniuTransport: async () => { if (++b > 1) throw new Error('quota'); return first; },
  }));
  assert.deepEqual([a, b], [1, 2]);
  assert.deepEqual(result.outboundFlights.map(o => o.flightNumber), ['CA4330']);
  assert.ok(result.providerStatus.tuniu.partialError && result.providerStatus.flyai.error);
  assert.ok(result.warnings.some(w => /访问受限/.test(w)));
  assert.ok(result.warnings.some(w => /部分航班查询失败/.test(w)));
});

test('航司与航班类型有严格边界，旧网关不回显条件时拒绝其候选', async t => {
  for (const bad of [{ airlineCode: '国航' }, { airlineCode: '123' }, { airlineCode: '01' }, { airlineCode: 'CA,CZ' },
    { flightMode: 'via' }, { travelTypes: ['train'] }, { earliestStartTime: 24 }]) {
    await assert.rejects(searchTransport({ ...query, ...bad }, {}, {}), /airlineCode|航班类型|时间范围/);
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 1, result: { structuredContent: {
    queriedAt: new Date().toISOString(), query: { ...base, arriveBy: '23:59' }, outboundFlights: first,
  } } }));
  const tool = createProviders({ baseUrl: 'https://example.invalid' }).find(t => t.name === 'travel_search_transport');
  await assert.rejects(tool.execute(query), /网关未确认航司/);
  const url = process.env.TRAVEL_OTA_MCP_URL;
  process.env.TRAVEL_OTA_MCP_URL = 'https://example.invalid';
  t.after(() => { if (url) process.env.TRAVEL_OTA_MCP_URL = url; else delete process.env.TRAVEL_OTA_MCP_URL; });
  await assert.rejects(callOtaMcp('tools/call', {}, { fetchImpl: async () =>
    Response.json({ id: 1, error: { code: -32029, message: 'private' } }) }), /供应商限制访问/);
});
