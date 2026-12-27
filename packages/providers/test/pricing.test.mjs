import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeDidaHotels } from '../server/providers/dida.mjs';
import { normalizeRailDirect } from '../server/providers/rail12306.mjs';
import { searchTuniuTickets } from '../server/ota/tuniu.mjs';
import { searchAttractionProducts } from '../server/providers/ota.mjs';
import { searchTransport, summarizeOffers } from '../server/mcp-data/transport.mjs';
import { searchStays } from '../server/mcp-data/stays.mjs';
import { resolveTrainNaming } from '../server/train-naming.mjs';

const hotel = (message, extra = {}) => ({ hotelId: 42, name: '示例',
  price: { lowestPrice: 108.5, currency: 'CNY', hasPrice: true, message, ...extra } });

test('道旅 2 晚报价从原始说明读取总价，不把每晚均价当总价', () => {
  const [first, second] = normalizeDidaHotels([
    hotel('查价成功。2晚总价：217CNY（约108.5CNY/晚）'),
    hotel('查价成功。2晚总价：1,174CNY（约587CNY/晚）', { lowestPrice: 587 }),
  ], 2);
  assert.equal(first.nightlyPrice, 108.5);
  assert.equal(first.totalPrice, 217);
  assert.equal(first.stayNights, 2);
  assert.equal(first.priceComplete, true);
  assert.equal(second.totalPrice, 1174);
  assert.equal(second.currency, 'CNY');
  assert.match(second.priceNote, /1,174CNY/);
});

test('道旅缺失、多晚、币种或金额不符均不推算总价', () => {
  const cases = [
    hotel('查价成功'),
    hotel('3晚总价：217CNY'),
    hotel('2晚总价：217USD'),
    hotel('2晚总价：180CNY'),
    hotel('2晚总价：217CNY', { currency: null }),
    hotel('2晚总价：217CNY', { lowestPrice: null }),
    hotel('2晚总价：217CNY', { hasPrice: false }),
  ];
  for (const item of normalizeDidaHotels(cases, 2)) {
    assert.equal(item.priceComplete, false);
    assert.equal(item.totalPrice, null);
  }
  assert.equal(normalizeDidaHotels([hotel('查价成功')], 1)[0].totalPrice, 108.5);
});

test('道旅未配置明确不可用，不将空列表解释为无房', async () => {
  const result = await searchStays({ city: '杭州', checkInDate: '2027-01-05', stayNights: 2 },
    {}, { providerAvailability: () => ({ dida: { configured: false } }), searchDidaHotels: async () => [] });
  assert.equal(result.ok, false);
  assert.match(result.warnings[0], /未配置/);
  assert.equal(result.query.budget, null);
});

const ticket = { productId: 4, resId: 1, resName: '演出票 1 大 1 小', startPrice: '458.0',
  departsDate: '2027-01-15', startDate: '2027-01-02', endDate: '2027-01-30' };

test('宋城可售期起价同时保留用户查询日期和对应日期，不标为当日实价', async () => {
  const offers = await searchTuniuTickets('杭州宋城', '2027-01-05', async (_name, args) => {
    assert.equal(JSON.parse(args.at(-1)).depart_date, '2027-01-05');
    return { tickets: [ticket] };
  });
  assert.equal(offers[0].price, 458);
  assert.equal(offers[0].requestedDate, '2027-01-05');
  assert.equal(offers[0].priceDate, '2027-01-15');
  assert.equal(offers[0].startingPrice, true);
  assert.equal(offers[0].priceComplete, false);
  assert.equal('validForDate' in offers[0], false);
});

test('查询公园门票不再先验排除，价格日期相同也保留起价约束', async () => {
  const places = [{ id: 'park', name: '示例公园', visitDate: '2027-01-15' }];
  const offers = await searchAttractionProducts('杭州', places, async binary =>
    binary === 'tuniu' ? { tickets: [ticket] } : { status: 0, data: { itemList: [] } }, true);
  assert.equal(offers[0].requestedDate, '2027-01-15');
  assert.equal(offers[0].priceComplete, false);
});

const rail = (date, overrides = {}) => ({
  start_train_code: 'T146', train_no: '550000T14600', start_date: date, arrive_date: date,
  start_time: '06:17', arrive_time: '14:30', from_station: '上海', to_station: '北京大兴',
  prices: [{ price: '2673', seat_name: '商务座', num: '有' }, { price: 783, seat_name: '二等座', num: '有' }],
  ...overrides,
});

test('按公告日期切换车次类别，2027 年 T146 保留二等座和商务座', () => {
  assert.equal(resolveTrainNaming('2026-11-24'), 'legacy');
  assert.equal(resolveTrainNaming('2026-11-25'), 'transition');
  assert.equal(resolveTrainNaming('2026-12-27'), 'transition');
  assert.equal(resolveTrainNaming('2026-12-28'), 'next');
  const [train, old] = normalizeRailDirect([rail('2027-01-05'), rail('2026-11-15')]);
  assert.equal(train.trainCategory, '高速旅客列车');
  assert.equal(train.seatOptions.length, 2);
  assert.equal(train.seatClass, '二等座');
  assert.equal(train.totalPrice, 783);
  assert.equal(train.priceComplete, true);
  assert.equal(old.priceComplete, false);
  assert.ok(old.warnings.length > 0);
  assert.equal(summarizeOffers([old]).lowestCompletePrice, null);
});

test('12306 未返回价格时避免误报零元', () => {
  const [train] = normalizeRailDirect([rail('2027-01-05', {
    prices: [{ price: null, seat_name: '二等座', num: '有' }],
  })]);
  assert.equal(train.totalPrice, null);
  assert.equal(train.priceComplete, false);
});

test('显式多源比较、单程和分钟边界，排除其他日期', async () => {
  const queries = [];
  const provider = source => async () => {
    queries.push(source);
    return normalizeRailDirect([
      rail('2027-01-05'), rail('2027-01-06'), rail('2027-01-05', { start_time: '06:18' }),
    ]);
  };
  const result = await searchTransport({
    originCity: '上海', destination: '北京', startDate: '2027-01-05', sources: ['rail12306', 'flyai'],
    earliestStartTime: 6 + 17 / 60, latestStartTime: 6.3, travelTypes: ['train'], oneWay: true,
  }, {}, {
    providerAvailability: () => ({ rail12306: { configured: true, label: '铁路' },
      flyai: { configured: true, label: '飞猪' }, tuniu: { configured: true, label: '途牛' } }),
    searchRailTickets: provider('rail'), searchTuniuTransport: provider('tuniu'), searchFlyaiTransport: provider('flyai'),
  });
  assert.deepEqual(queries.sort(), ['flyai', 'rail']);
  assert.equal(result.outboundTrains.length, 2);
  assert.equal(result.returnDate, null);
  assert.ok(result.warnings.some(message => message.includes('其他出发日期')));
  assert.equal(result.outboundTrains[0].departureAt, '2027-01-05T06:17:00');
});
