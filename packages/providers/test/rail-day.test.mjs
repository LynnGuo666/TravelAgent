import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import { createProviders } from '../index.mjs';
import { createServer as createGateway } from '../deploy/travel-data-mcp/server.mjs';
import { searchTransport } from '../server/mcp-data/transport.mjs';

const day = '2027-01-05';
const query = { originCity: '上海', destination: '杭州', startDate: day, includeTransfers: false,
  sources: ['rail12306'], travelTypes: ['train'] };
const time = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
const departures = Array.from({ length: 340 }, (_, i) => 6 * 60 + 3 * i);

function services(date) {
  return departures.map((minutes, i) => ({
    start_train_code: (i % 2 ? 'G' : 'T') + i, train_no: String(i),
    start_date: date, arrive_date: date, from_station: '甲', to_station: '乙',
    start_time: time(minutes), arrive_time: time(minutes + (i === 288 ? 12 : 30)),
    prices: [{ price: i === 267 ? 19 : 500 - i, seat_name: '二等座', num: i === 339 ? '无' : '有' }],
  }));
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

test('同一批往返直达每方向查询一次，包内保留 340 班，网关 60 班覆盖全天与关键报价', async () => {
  const calls = [];
  const source = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, params } = JSON.parse(body);
    calls.push(params);
    const { date, limitedNum } = params.arguments;
    const rows = services(date).slice(0, limitedNum || undefined);
    res.end(JSON.stringify({ id, result: { content: [{ type: 'text', text: JSON.stringify(rows) }] } }));
  });
  const gateway = createGateway();
  const previous = process.env.TRAVEL_12306_MCP_URL;
  try {
    process.env.TRAVEL_12306_MCP_URL = await listen(source) + '/mcp';
    const api = createProviders({ baseUrl: await listen(gateway) }).find(t => t.name === 'travel_search_transport');
    const roundTrip = { ...query, returnDate: '2027-01-07' };
    const result = await api.execute(roundTrip);
    assert.equal(result.ok, true);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(c => c.name === 'get-tickets' && c.arguments.limitedNum === 0));
    assert.equal(result.summary.totalOffers, 680);
    for (const [field, date] of [['outboundTrains', day], ['returnTrains', '2027-01-07']]) {
      const rows = result[field];
      assert.equal(rows.length, 60);
      assert.equal(result.summary[field].returnedCount, 60);
      assert.equal(result.summary[field].count, 340);
      assert.equal(result.summary[field].lowestCompletePrice, 19);
      assert.equal(result.summary[field].shortestMinutes, 12);
      assert.ok(rows.some(r => r.durationMinutes === 12));
      assert.ok(rows.some(r => r.priceComplete && r.totalPrice === 19));
      assert.equal(rows[0].departureAt, date + 'T06:00:00');
      assert.equal(rows.at(-1).departureAt, date + 'T22:57:00');
      assert.equal(rows.filter(r => r.priceComplete).at(-1).departureAt, date + 'T22:54:00');
      assert.equal(new Set(rows.map(r => r.departureAt.slice(11, 13))).size, 17);
    }
    assert.equal(result.warnings.filter(s => s.includes('340 条')).length, 2);

    const custom = { disabled: ['flyai'], priorities: {
      trains: ['rail12306', 'flyai', 'tuniu'], flights: ['flyai', 'tuniu', 'duffel'],
      attractions: ['flyai', 'tuniu'], map: ['amap', 'mapkit', 'osm'],
    } };
    for (const policy of [undefined, custom]) {
      calls.length = 0;
      const local = createProviders({ baseUrl: null, policy }).find(t => t.name === api.name);
      const full = await local.execute(roundTrip);
      assert.equal(calls.length, 2);
      assert.equal(full.summary.totalOffers, 680);
      for (const field of ['outboundTrains', 'returnTrains']) {
        assert.equal(full[field].length, 340);
        assert.equal(full.summary[field].count, full[field].length);
        assert.equal(full.summary[field].returnedCount, undefined);
        assert.equal(full.summary[field].lowestCompletePrice, result.summary[field].lowestCompletePrice);
        assert.equal(full.summary[field].shortestMinutes, result.summary[field].shortestMinutes);
        assert.deepEqual(full[field].map(r => r.departureAt.slice(11, 16)), departures.map(time));
      }
      assert.ok(!full.warnings.some(s => s.includes('340 条')));
    }
  } finally {
    if (previous === undefined) delete process.env.TRAVEL_12306_MCP_URL;
    else process.env.TRAVEL_12306_MCP_URL = previous;
    gateway.close();
    source.close();
  }
});

function trainSource(overrides = {}) {
  return {
    providerAvailability: () => ({ rail12306: { configured: true, label: '12306' } }),
    searchRailTickets: async () => departures.map((m, index) => ({
      id: String(index), trainNumber: (index % 2 ? 'G' : 'T') + index,
      departureAt: day + 'T' + time(m) + ':00', arrivalAt: day + 'T' + time(m + 30) + ':00',
      priceComplete: true, totalPrice: 500 - index, currency: 'CNY', ...overrides,
    })),
  };
}

test('晚间半点窗口与新字头在抽样前处理，其他日期的班次不参与最低价统计', async () => {
  const src = trainSource();
  const list = await src.searchRailTickets();
  list.unshift({ ...list[330], id: 'other-day', totalPrice: 1, departureAt: '2027-01-06T22:30:00' });
  src.searchRailTickets = async () => list;
  const out = await searchTransport({ ...query, trainFilterFlags: 'T', earliestStartTime: 22.5,
    latestStartTime: 22.8, sortBy: 'price' }, {}, src);
  assert.deepEqual(out.outboundTrains.map(t => t.trainNumber), ['T334', 'T332', 'T330']);
  assert.equal(out.summary.outboundTrains.lowestCompletePrice, 166);
  assert.equal(out.summary.outboundTrains.returnedCount, undefined);
  assert.ok(out.warnings.some(s => s.includes('其他出发日期')));
});

test('大列表先排序再抽样，顺序与最优报价不被出发时段覆盖', async () => {
  for (const reverse of [false, true]) {
    const out = await searchTransport({ ...query, sortBy: 'price', sortReverse: reverse }, {}, trainSource());
    const prices = out.outboundTrains.map(r => r.totalPrice);
    assert.deepEqual(prices, [...prices].sort((a, b) => reverse ? b - a : a - b));
    assert.equal(prices[0], reverse ? 500 : 161);
    assert.equal(out.summary.outboundTrains.lowestCompletePrice, 161);
  }
});

test('席别明细较大时仍限制每个方向的 JSON 字节数，明示截取情况', async () => {
  const out = await searchTransport(query, {}, trainSource({ priceBasis: '一等座'.repeat(1800) }));
  assert.ok(Buffer.byteLength(JSON.stringify(out.outboundTrains)) <= 192 * 1024);
  assert.equal(out.summary.outboundTrains.returnedCount, out.outboundTrains.length);
  assert.ok(out.outboundTrains.length > 0 && out.outboundTrains.length < 60);
  assert.ok(out.warnings.some(s => s.includes('去程火车匹配')));
});

test('分方向回退，直达失败时中转空结果不掩盖故障，中转失败保留直达且不查 OTA', async () => {
  const calls = [];
  const provider = {
    providerAvailability: () => ({ rail12306: { configured: true, label: '12306' },
      flyai: { configured: true, label: '飞猪' } }),
    searchRailTickets: async (_from, _to, date, _filters, { onPartial }) => {
      onPartial(date === day ? 'interline' : 'direct');
      return date === day ? await trainSource().searchRailTickets() : [];
    },
    searchFlyaiTransport: async (_kind, _from, _to, date) => {
      calls.push(date);
      return [{ id: 'fly', departureAt: date + 'T09:00:00', arrivalAt: date + 'T10:00:00',
        trainNumber: 'T1', totalPrice: 60, currency: 'CNY', priceComplete: true }];
    },
  };
  const out = await searchTransport({ ...query, includeTransfers: true, sources: undefined, returnDate: '2027-01-07' }, {}, provider);
  assert.deepEqual(calls, ['2027-01-07']);
  assert.equal(out.providerStatus.rail12306.partialError, true);
  assert.equal(out.outboundTrains[0].sourceId, 'rail12306');
  assert.equal(out.returnTrains[0].sourceId, 'flyai');
  assert.ok(out.warnings.some(s => s.includes('去程中转查询失败')));
  assert.ok(out.warnings.some(s => s.includes('返程直达查询失败')));
  const only = await searchTransport({ ...query, includeTransfers: true, startDate: '2027-01-07' }, {}, provider);
  assert.equal(only.ok, false);
  assert.equal(calls.length, 1);
});
