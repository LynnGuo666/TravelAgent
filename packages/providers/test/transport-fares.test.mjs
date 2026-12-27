import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlyaiTransport, searchFlyai } from '../server/ota/flyai.mjs';
import { normalizeTuniuFlights, normalizeTuniuTrains, searchTuniu } from '../server/ota/tuniu.mjs';
import { isoLocal } from '../server/ota/normalize.mjs';
import { summarizeOffers, validOffers } from '../server/mcp-data/transport.mjs';

const day = '2027-01-05';
const train = {
  marketingTransportNo: 'V751', seatClassName: '硬座',
  depStationName: '上海松江站', arrStationName: '杭州站',
  depDateTime: day + ' 09:27:00', arrDateTime: day + ' 11:01:00',
};
const journey = (price, segment = train) => ({ price, journeys: [{ segments: [segment] }] });

test('飞猪试用返回 2x 时保留真实列车与席别，明确告知隐藏票价，不推算为数字', async () => {
  const rows = await searchFlyai('train', '上海', '杭州', day, async (binary, args) => {
    assert.equal(binary, 'flyai');
    assert.equal(args[0], 'search-train');
    return { status: 0, data: { itemList: [journey('2x'), journey('￥3*')] } };
  });
  assert.equal(validOffers(rows).length, 2);
  for (const row of rows) {
    assert.equal(row.trainNumber, 'V751');
    assert.equal(row.seatClass, '硬座');
    assert.equal(row.departureAt, day + 'T09:27:00');
    assert.equal(row.totalPrice, null);
    assert.equal(row.currency, null);
    assert.equal(row.priceComplete, false);
    assert.match(row.priceBasis, /隐藏.*票价/);
    assert.equal(row.priceMasked, true);
  }
  assert.equal(summarizeOffers(rows).pricedCount, 0);
});

test('飞猪完整数字只作参考价，未知值、无车次和空行不误报为遮价或已核实金额', () => {
  const rows = normalizeFlyaiTransport([null, journey(null, null), journey(80, {}), journey('25.50'), journey(null)], 'train');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].totalPrice, 25.5);
  assert.equal(rows[0].priceComplete, false);
  assert.equal(rows[1].totalPrice, null);
  assert.doesNotMatch(rows[1].priceBasis, /隐藏/);
  assert.equal(rows[1].priceMasked, undefined);
  assert.equal(summarizeOffers(rows).lowestCompletePrice, null);
  const [flight] = normalizeFlyaiTransport([journey('300', { ...train, marketingTransportNo: 'FM9103' })], 'flight');
  assert.equal(flight.totalPrice, 300);
  assert.match(flight.priceBasis, /税费/);
  assert.equal(flight.priceComplete, false);
});

const direct = {
  flightNumber: 'CZ8881', type: '直飞', basePrice: '350', totalTax: '200', cabinClass: '经济舱',
  departureTime: day + ' 09:15', arrivalTime: day + ' 11:40', departureTerminal: 'T2', arrivalTerminal: 'T1',
};

test('途牛机票解包后按基价和税费合计，零税有效，缺税或基价不丢失时刻也不进入最低价', async () => {
  const rows = await searchTuniu('flight', '上海', '北京', day, async (binary, args) => {
    assert.equal(binary, 'tuniu');
    assert.equal(args[2], 'searchLowestPriceFlight');
    assert.equal(JSON.parse(args.at(-1)).departureDate, day);
    const data = [direct, { ...direct, basePrice: '700', totalTax: '0' },
      { ...direct, totalTax: null }, { ...direct, basePrice: '3xx' }];
    return { success: true, result: { structuredContent: { result: { successCode: true, data } } } };
  });
  assert.equal(validOffers(rows).length, 4);
  assert.equal(rows[0].flightSegments[0].departureTerminal, 'T2');
  assert.equal(rows[0].flightSegments[0].arrivalTerminal, 'T1');
  assert.equal(rows[0].flightSegments[0].cabinClass, '经济舱');
  assert.deepEqual(rows.map(row => row.totalPrice), [550, 700, null, null]);
  assert.equal(summarizeOffers(rows).lowestCompletePrice, 550);
  for (const row of rows.slice(2)) {
    assert.equal(row.departureAt, day + 'T09:15:00');
    assert.equal(row.priceComplete, false);
    assert.equal(row.currency, null);
    assert.match(row.priceBasis, /含税票价待核实/);
  }
});

test('途牛单条脏数据不阻断整批，不自动推断跨天或把次日航班算到查询日', () => {
  const data = [null, { ...direct, departureTime: 915 }, { ...direct, departureTime: '23:50', arrivalTime: '02:00' },
    { ...direct, departureTime: '2027-01-06 09:15', arrivalTime: '2027-01-06 11:40' },
    { ...direct, departureTime: '23:50', arrivalTime: '2027-01-06 02:00', basePrice: '150.10', totalTax: '0.20' }];
  const rows = normalizeTuniuFlights({ data }, day);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].arrivalAt, '2027-01-06T02:00:00');
  assert.equal(rows[0].totalPrice, 150.3);
});

test('交通供应商仅采用有效的站点当地时间，不截断时区或接受滚动日期', () => {
  assert.equal(isoLocal('2028-02-29 11:01'), '2028-02-29T11:01:00');
  assert.equal(isoLocal('2027-01-05T11:01:42.000'), '2027-01-05T11:01:42');
  for (const value of ['2027-02-29 09:00', day + ' 24:01', day + ' 09:60', day + ' 09:12:60', day + 'T09:27:00Z',
    day + 'T09:27:00-05:00', day + ' 09:27 unknown', 123, null]) assert.equal(isoLocal(value), null);
  assert.deepEqual(normalizeFlyaiTransport([journey('25', { ...train, arrDateTime: '2027-02-30 10:20' })], 'train'), []);
  const valid = { trainNum: 'T123', departureTime: '09:30', arrivalTime: '11:00', trainType: 'direct',
    price: { edzPrice: 65 }, seatAvailable: { edzNum: 1 } };
  const rows = normalizeTuniuTrains({ data: [null, { ...valid, departureTime: 930 }, valid] }, day);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].departureAt, day + 'T09:30:00');
  assert.equal(rows[0].totalPrice, 65);
});
