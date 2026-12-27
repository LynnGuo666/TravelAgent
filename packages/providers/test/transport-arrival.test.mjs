import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviders } from '../index.mjs';
import { tools } from '../server/tools.mjs';
import { searchTransport } from '../server/mcp-data/transport.mjs';
import { normalizeRailDirect, normalizeRailTransfers } from '../server/providers/rail12306.mjs';
import { normalizeDuffelOffers } from '../server/providers/duffel.mjs';
import { normalizeFlyaiTransport } from '../server/ota/flyai.mjs';
import { normalizeTuniuFlights } from '../server/ota/tuniu.mjs';

const day = '2027-01-05';
const query = { originCity: '上海', destination: '北京', startDate: day, arriveBy: '10:15' };
const providers = overrides => ({
  providerAvailability: () => ({
    rail12306: { configured: true, label: '12306' }, flyai: { configured: true, label: '飞猪' },
    tuniu: { configured: true, label: '途牛' }, duffel: { configured: true, label: 'Duffel' },
  }),
  ...overrides,
});
const rail = (code, start, end, fare = 500) => ({
  start_train_code: code, start_date: day, arrive_date: day, start_time: start, arrive_time: end,
  prices: [{ price: fare, seat_name: '二等座', num: '有' }],
});

test('MCP 参数和执行层只接受单程 HH:mm，往返需拆开查', async () => {
  const field = tools.find(tool => tool.name === 'travel_search_transport').inputSchema.properties.arriveBy;
  const pattern = new RegExp(field.pattern);
  assert.equal(field.type, 'string');
  for (const time of ['00:00', '09:05', '23:59']) assert.match(time, pattern);
  for (const arriveBy of [null, 915, '', '9:15', '09:5', '09:60', '24:00', '10:15:00', ' 10:15', '10:15Z']) {
    assert.doesNotMatch(String(arriveBy), pattern);
    await assert.rejects(searchTransport({ ...query, arriveBy }, {}, {}), /arriveBy.*HH:mm/);
  }
  for (const roundTrip of [{ days: 1 }, { returnDate: day }, { oneWay: false }, { oneWay: true, returnDate: day }]) {
    await assert.rejects(searchTransport({ ...query, ...roundTrip }, {}, {}), /往返.*分别单程/);
  }
});

test('直达先筛最晚到站时间，再排序、汇总和截取 60 条，未指定时仍保留晚到和跨日班次', async () => {
  const rows = normalizeRailDirect([
    ...Array.from({ length: 75 }, (_, i) => rail('T' + i, '06:00', '10:16', 100)),
    { ...rail('T76', '22:15', '00:10', 80), arrive_date: '2027-01-06' },
    rail('T77', '06:15', '10:15'), rail('T78', '06:12', '10:14', null),
  ]);
  const sources = providers({ searchRailTickets: async () => rows });
  const input = { ...query, sortBy: 'price', travelTypes: ['train'] };
  const result = await searchTransport(input, {}, sources);
  assert.equal(result.query.arriveBy, '10:15');
  assert.equal(result.query.oneWay, true);
  assert.deepEqual(result.outboundTrains.map(row => row.trainNumber), ['T77', 'T78']);
  assert.equal(result.outboundTrains[1].priceComplete, false);
  assert.equal(result.outboundTrains[1].totalPrice, null);
  assert.equal(result.timings['rail12306.train'].outbound.count, 2);
  assert.equal(result.summary.totalOffers, 2);
  assert.equal(result.summary.outboundTrains.lowestCompletePrice, 500);
  assert.equal(result.summary.outboundTrains.completeCount, 1);
  assert.deepEqual(result.warnings, []);
  const unrestricted = await searchTransport({ ...input, arriveBy: undefined }, {}, sources);
  assert.equal('arriveBy' in unrestricted.query, false);
  assert.equal(unrestricted.summary.totalOffers, rows.length);
  assert.equal(unrestricted.outboundTrains.length, 60);
  assert.equal(unrestricted.summary.outboundTrains.lowestCompletePrice, 80);
});

test('中转只看最终到站，拒绝冲突时刻，保留直达失败和日期不符提示', async () => {
  const transfer = (start, end) => ({ start_date: day, ticketList: [rail('T1', '06:00', '08:00'), rail('T2', start, end)] });
  const result = await searchTransport({ ...query, travelTypes: ['train'], sources: ['rail12306'] }, {}, providers({
    searchRailTickets: async (_from, _to, _date, _filters, { onPartial }) => {
      onPartial('direct');
      return [
        ...normalizeRailTransfers([transfer('08:15', '10:15'), transfer('08:15', '10:16'), transfer('07:50', '09:30')]),
        ...normalizeRailDirect([{ ...rail('T3', '06:00', '08:00'), start_date: '2027-01-04' }]),
      ];
    },
  }));
  assert.equal(result.ok, true);
  assert.equal(result.providerStatus.rail12306.partialError, true);
  assert.equal(result.outboundTrains.length, 1);
  assert.equal(result.outboundTrains[0].arrivalAt, day + 'T10:15:00');
  assert.equal(result.outboundTrains[0].trainSegments.length, 2);
  assert.ok(result.warnings.some(message => message.includes('直达查询失败')));
  assert.ok(result.warnings.some(message => message.includes('其他出发日期')));
});

test('混合查询同时过滤火车和航班，保留截止分钟内的隐藏价，剔除隔夜和逾时的低价', async () => {
  const flight = (time, price) => ({
    flightNumber: 'FM1', departureTime: '07:00', arrivalTime: time, basePrice: price, totalTax: 20,
  });
  const journey = end => ({ price: '3x', journeys: [{ segments: [
    { marketingTransportNo: 'CA1', depDateTime: day + ' 06:00', arrDateTime: day + ' 08:00' },
    { marketingTransportNo: 'CA2', depDateTime: day + ' 08:45', arrDateTime: day + ' ' + end },
  ] }] });
  const result = await searchTransport(query, {}, providers({
    searchRailTickets: async () => normalizeRailDirect([rail('T1', '06:00', '10:14'), rail('T2', '06:00', '10:16')]),
    searchFlyaiTransport: async kind => normalizeFlyaiTransport([journey('10:15:59'), journey('10:16:00')], kind),
    searchTuniuTransport: async () => normalizeTuniuFlights({ data: [
      flight('10:15', 410), flight('10:16', 105), flight('2027-01-06 00:15', 110),
    ] }, day),
  }));
  assert.equal(result.summary.totalOffers, 3);
  assert.equal(result.outboundTrains.length, 1);
  assert.equal(result.outboundFlights.length, 2);
  assert.equal(result.outboundFlights[0].priceMasked, true);
  assert.equal(result.summary.outboundFlights.lowestCompletePrice, 430);
});

test('按机场当地时钟判断跨时区行程，拒绝日期或时刻不明的到达信息', async () => {
  const arrivals = [day + 'T00:00:59', day + 'T00:01', null, day + 'T00:00:61', day + 'T00:00Z',
    day + 'T00:00x', day + 'T24:00', day + 'T10:60', '2027-01-04T20:00', '2027-01-06T00:00'];
  const sources = providers({ searchDuffelFlights: async () => normalizeDuffelOffers(arrivals.map((arrival, i) => ({
    id: 'offer-' + i, total_currency: 'USD', total_amount: '100', slices: [{ duration: 'PT2H',
      segments: [{ departing_at: day + 'T01:00:00', arriving_at: arrival }] }],
  }))) });
  const input = { ...query, sources: ['duffel'], travelTypes: ['flight'] };
  const midnight = await searchTransport({ ...input, arriveBy: '00:00' }, {}, sources);
  assert.deepEqual(midnight.outboundFlights.map(row => row.id), ['offer-0']);
  assert.equal(midnight.outboundFlights[0].durationMinutes, 120);
  const evening = await searchTransport({ ...input, arriveBy: '23:59' }, {}, sources);
  assert.deepEqual(evening.outboundFlights.map(row => row.id), ['offer-0', 'offer-1']);
});

test('先筛后回退，默认和自定义来源顺序均生效，指定单一来源时不擅自扩展', async () => {
  const late = normalizeRailDirect([rail('T1', '06:00', '11:00')]);
  const onTime = normalizeRailDirect([rail('T2', '06:00', '10:05')]);
  const sources = providers({
    searchRailTickets: async () => late, searchFlyaiTransport: async () => late, searchTuniuTransport: async () => onTime,
  });
  const input = { ...query, travelTypes: ['train'] };
  for (const policy of [undefined, { disabled: [], priorities: { trains: ['flyai', 'rail12306', 'tuniu'] } }]) {
    const result = await searchTransport(input, {}, sources, policy);
    assert.deepEqual(result.outboundTrains.map(row => row.sourceId), ['tuniu']);
    assert.equal(result.providerStatus.rail12306.error, false);
    assert.ok(result.warnings.some(message => message.includes('已补查')));
  }
  const limited = await searchTransport({ ...input, sources: ['rail12306'] }, {}, sources);
  assert.equal(limited.ok, true);
  assert.equal(limited.summary.totalOffers, 0);
  assert.deepEqual(Object.keys(limited.timings), ['rail12306.train']);
  assert.ok(limited.warnings.some(message => message.includes('不能推断为无票')));
  assert.ok(!limited.warnings.some(message => message.includes('其他出发日期')));
});

test('远程调用拒绝不合法的到达约束和旧网关忽略本次时限的结果，不影响未限时查询', async t => {
  const transport = createProviders({ baseUrl: 'https://gateway.invalid', gatewayToken: '' })
    .find(tool => tool.name === 'travel_search_transport');
  let echo;
  const request = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const input = JSON.parse(body).params.arguments;
    const structuredContent = { queriedAt: day + 'T05:00:00Z', query: { ...input, arriveBy: echo } };
    return Response.json({ id: 1, result: { structuredContent } });
  });
  await assert.rejects(transport.execute({ ...query, days: 2 }), /往返.*分别单程/);
  await assert.rejects(transport.execute({ ...query, arriveBy: '09:72' }), /arriveBy.*HH:mm/);
  assert.equal(request.mock.callCount(), 0);
  await transport.execute({ ...query, arriveBy: undefined });
  await assert.rejects(transport.execute(query), /网关.*arriveBy/);
  echo = '12:30';
  await assert.rejects(transport.execute(query), /网关.*arriveBy/);
  echo = query.arriveBy;
  assert.equal((await transport.execute(query)).query.arriveBy, query.arriveBy);
});
