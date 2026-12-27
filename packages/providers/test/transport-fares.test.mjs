import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlyaiTransport, searchFlyai } from '../server/ota/flyai.mjs';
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
  assert.equal(summarizeOffers(rows).lowestCompletePrice, null);
  const [flight] = normalizeFlyaiTransport([journey('300', { ...train, marketingTransportNo: 'FM9103' })], 'flight');
  assert.equal(flight.totalPrice, 300);
  assert.match(flight.priceBasis, /税费/);
  assert.equal(flight.priceComplete, false);
});
