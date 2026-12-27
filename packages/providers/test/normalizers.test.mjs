import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeRailDirect, normalizeRailTransfers } from '../server/providers/rail12306.mjs';
import { normalizeDuffelOffers } from '../server/providers/duffel.mjs';
import { filterTrains, orderOffers, summarizeOffers, validOffers, withDuration } from '../server/mcp-data/transport.mjs';

function row(overrides = {}) {
  return {
    start_train_code: 'G1',
    train_no: 'G1',
    start_date: '2026-10-26',
    arrive_date: '2026-10-26',
    start_time: '08:00',
    arrive_time: '12:30',
    from_station: '深圳北',
    to_station: '北京西',
    lishi: '04:30',
    prices: [
      { price: '1000.5', seat_name: '二等座', num: '有' },
      { price: '1600', seat_name: '一等座', num: '3' },
    ],
    ...overrides,
  };
}

test('normalizeRailDirect 取可售席别里最便宜的一档作为总价', () => {
  const [offer] = normalizeRailDirect([row()]);
  assert.equal(offer.provider, '12306 MCP（社区）');
  assert.equal(offer.departureAt, '2026-10-26T08:00:00');
  assert.equal(offer.arrivalAt, '2026-10-26T12:30:00');
  assert.equal(offer.totalPrice, 1000.5);
  assert.equal(offer.currency, 'CNY');
  assert.equal(offer.seatClass, '二等座');
  assert.equal(offer.priceComplete, true);
  assert.equal(offer.seatsAvailable, null); // 「有」没有具体票数
  assert.equal(offer.seatOptions.length, 2);
  assert.equal(offer.seatOptions[1].available, true);
  assert.equal(offer.seatOptions[1].count, 3);
});

test('normalizeRailDirect 全部售罄时不编造价格', () => {
  const [offer] = normalizeRailDirect([row({ prices: [{ price: '1000', seat_name: '二等座', num: '无' }] })]);
  assert.equal(offer.totalPrice, null);
  assert.equal(offer.currency, null);
  assert.equal(offer.seatAvailability, '无可售席别');
  assert.equal(offer.priceComplete, false);
  assert.equal(offer.seatOptions[0].available, false);
});

test('normalizeRailDirect 丢弃缺时刻的脏数据', () => {
  assert.deepEqual(normalizeRailDirect([row({ start_time: undefined })]), []);
  assert.deepEqual(normalizeRailDirect([row({ start_date: '' })]), []);
  assert.deepEqual(normalizeRailDirect([null, 42, 'x']), []);
  assert.deepEqual(normalizeRailDirect(undefined), []);
});

test('normalizeRailDirect 非数字票价被忽略', () => {
  const [offer] = normalizeRailDirect([row({ prices: [{ price: '面议', seat_name: '二等座', num: '有' }, { price: '880', seat_name: '二等座', num: '2' }] })]);
  assert.equal(offer.totalPrice, 880);
  assert.equal(offer.seatOptions.length, 1);
});

test('normalizeRailTransfers 把两段票合成一个中转方案', () => {
  const [offer] = normalizeRailTransfers([{
    start_date: '2026-10-26',
    first_train_no: 'G1',
    second_train_no: 'G2',
    middle_station_name: '武汉',
    same_station: true,
    same_train: false,
    wait_time: '01:10',
    ticketList: [
      row({ prices: [{ price: '1000.5', seat_name: '二等座', num: '9' }, { price: '1600', seat_name: '一等座', num: '3' }] }),
      row({ start_train_code: 'G2', train_no: 'G2', from_station: '武汉', to_station: '北京西', start_time: '13:40', arrive_time: '17:00',
        prices: [{ price: '500', seat_name: '二等座', num: '7' }] }),
    ],
  }]);
  assert.equal(offer.stops, 1);
  assert.equal(offer.trainNumber, 'G1 → G2');
  assert.equal(offer.departureAt, '2026-10-26T08:00:00');
  assert.equal(offer.arrivalAt, '2026-10-26T17:00:00');
  assert.equal(offer.totalPrice, 1500.5);
  assert.equal(offer.seatClass, '二等座 / 二等座');
  assert.equal(offer.seatsAvailable, 7); // 每段都有具体票数时取最小值
  assert.equal(offer.transfer.station, '武汉');
  assert.equal(offer.transfer.sameStation, true);
  assert.equal(offer.transfer.sameTrain, false);
  assert.equal(offer.transfer.waitTime, '01:10');
  assert.equal(offer.priceComplete, true);
});

test('同车分段的不同分票站不应被整日排序合并', () => {
  const options = normalizeRailTransfers(['衡阳东', '长沙南'].map(station => ({
    start_date: '2026-10-26', first_train_no: 'G1', second_train_no: 'G1', same_train: true,
    ticketList: [row({ to_station: station }), row({ from_station: station, start_time: '12:32', arrive_time: '17:00' })],
  })));
  assert.equal(orderOffers(options).length, 2);
  assert.equal(options[0].transfer.sameTrain, true);
});

test('normalizeRailTransfers 任一段无票时整单价格置空', () => {
  const [offer] = normalizeRailTransfers([{
    start_date: '2026-10-26',
    middle_station_name: '武汉',
    ticketList: [
      row(),
      row({ start_train_code: 'G2', start_time: '13:40', arrive_time: '17:00', prices: [{ price: '500', seat_name: '二等座', num: '无' }] }),
    ],
  }]);
  assert.equal(offer.totalPrice, null);
  assert.equal(offer.currency, null);
  assert.equal(offer.priceComplete, false);
  assert.equal(offer.seatAvailability, '部分车程无可售席别');
  assert.equal(offer.transfer.sameStation, null);
  assert.equal(offer.transfer.sameTrain, null);
});

test('normalizeRailTransfers 丢弃不足两段的输入', () => {
  assert.deepEqual(normalizeRailTransfers([{ ticketList: [row()] }]), []);
  assert.deepEqual(normalizeRailTransfers([{ ticketList: null }]), []);
  assert.deepEqual(normalizeRailTransfers('nope'), []);
});

test('normalizeRailTransfers 容忍脏行与脏票段', () => {
  assert.deepEqual(normalizeRailTransfers([null, 42, { ticketList: [row(), null] }, { ticketList: 'x' }]), []);
});

function duffelOffer(overrides = {}) {
  return {
    id: 'off_0001',
    total_amount: '1234.50',
    total_currency: 'CNY',
    base_amount: '1000',
    tax_amount: '234.50',
    expires_at: '2026-10-26T00:00:00Z',
    conditions: {
      change_before_departure: { allowed: true, penalty_amount: '0', penalty_currency: 'CNY' },
      refund_before_departure: { allowed: false, penalty_amount: null, penalty_currency: null },
    },
    slices: [{
      fare_brand_name: '标准',
      segments: [{
        marketing_carrier: { name: '中国国航', iata_code: 'CA' },
        marketing_carrier_flight_number: '1234',
        operating_carrier: { name: '中国国航', iata_code: 'CA' },
        operating_carrier_flight_number: '1234',
        aircraft: { name: 'Airbus A320', iata_code: '320' },
        departing_at: '2026-10-26T08:00:00',
        arriving_at: '2026-10-26T10:00:00',
        duration: 'PT2H',
        origin: { name: '深圳宝安', iata_code: 'SZX' },
        destination: { name: '北京首都', iata_code: 'PEK' },
        origin_terminal: 'T3',
        destination_terminal: 'T2',
        passengers: [{
          cabin_class_marketing_name: '经济舱',
          baggages: [{ type: 'carry_on', quantity: 1 }, { type: 'checked', quantity: 2 }],
          cabin: { amenities: { wifi: { available: true, cost: 'free' }, power: { available: true }, seat: { type: 'standard', legroom: 'standard', pitch: 30 } } },
        }],
      }],
    }],
    ...overrides,
  };
}

test('normalizeDuffelOffers 归一化航班与行李/退改信息', () => {
  const [flight] = normalizeDuffelOffers([duffelOffer()]);
  assert.equal(flight.id, 'off_0001');
  assert.equal(flight.provider, 'Duffel');
  assert.equal(flight.flightNumber, 'CA1234');
  assert.equal(flight.origin, 'SZX');
  assert.equal(flight.destination, 'PEK');
  assert.equal(flight.stops, 0);
  assert.equal(flight.totalPrice, 1234.5);
  assert.equal(flight.basePrice, 1000);
  assert.equal(flight.taxAmount, 234.5);
  assert.equal(flight.currency, 'CNY');
  assert.equal(flight.priceComplete, true);
  assert.deepEqual(flight.baggage, { carryOnPieces: 1, checkedPieces: 2, weightKg: null });
  assert.equal(flight.changePolicy.allowed, true);
  assert.equal(flight.changePolicy.penaltyAmount, 0);
  assert.equal(flight.refundPolicy.allowed, false);
  assert.equal(flight.flightSegments[0].amenities.wifi, true);
  assert.equal(flight.flightSegments[0].amenities.seatPitchInches, 30);
  assert.equal(flight.flightSegments[0].durationMinutes, 120);
  assert.equal(flight.flightSegments[0].departureTerminal, 'T3');
});

test('normalizeDuffelOffers 丢弃无航段或价格不完整的报价', () => {
  assert.deepEqual(normalizeDuffelOffers([duffelOffer({ slices: [] })]), []);
  assert.deepEqual(normalizeDuffelOffers([duffelOffer({ total_amount: null })]), []);
  assert.deepEqual(normalizeDuffelOffers([duffelOffer({ total_amount: '不是数字' })]), []);
});

test('normalizeDuffelOffers 容忍脏输入而不是抛错', () => {
  assert.deepEqual(normalizeDuffelOffers(null), []);
  assert.deepEqual(normalizeDuffelOffers('nope'), []);
  assert.deepEqual(normalizeDuffelOffers([null, 42, 'x']), []);
});

test('normalizeDuffelOffers 最多保留 30 条', () => {
  const offers = Array.from({ length: 40 }, (_, index) => duffelOffer({ id: `off_${index}` }));
  assert.equal(normalizeDuffelOffers(offers).length, 30);
});

const departure = 'departureAt', arrival = 'arrivalAt';
function offer(overrides = {}) {
  return { id: 'x-1', departureAt: '2026-10-26T08:00:00', arrivalAt: '2026-10-26T10:00:00', totalPrice: 100, currency: 'CNY', ...overrides };
}

test('validOffers 保留完整报价，包括供应商遮蔽价格的情况', () => {
  assert.equal(validOffers([offer()]).length, 1);
  assert.equal(validOffers([offer({ totalPrice: null, currency: null })]).length, 1);
});

test('validOffers 丢弃缺 id / 缺时刻 / 价格与币种不配套的报价', () => {
  assert.equal(validOffers([offer({ id: undefined })]).length, 0);
  assert.equal(validOffers([offer({ departureAt: '2026-10-26' })]).length, 0);
  assert.equal(validOffers([offer({ arrivalAt: null })]).length, 0);
  assert.equal(validOffers([offer({ totalPrice: null, currency: 'CNY' })]).length, 0);
  assert.equal(validOffers([offer({ totalPrice: 100, currency: null })]).length, 0);
  assert.equal(validOffers([offer({ totalPrice: -1 })]).length, 0);
  assert.equal(validOffers([offer({ totalPrice: Number.NaN })]).length, 0);
});

test('validOffers 对非数组输入返回空数组', () => {
  assert.deepEqual(validOffers(undefined), []);
  assert.deepEqual(validOffers({ offers: [] }), []);
});

test('withDuration 在顶层补时长，已有的不被覆盖', () => {
  assert.equal(withDuration(offer()).durationMinutes, 120);
  assert.equal(withDuration(offer({ durationMinutes: 90 })).durationMinutes, 90);
  const invalid = withDuration(offer({ arrivalAt: '2026-10-26T08:00:00' }));
  assert.equal('durationMinutes' in invalid, false);
});

test('summarizeOffers 只用价格完整的报价算最低价', () => {
  const rows = [
    offer({ totalPrice: 100, priceComplete: false }),
    offer({ totalPrice: 300, priceComplete: true }),
    offer({ totalPrice: 200, priceComplete: true }),
    offer({ totalPrice: null, currency: null, priceComplete: false }),
  ].map(withDuration);
  assert.deepEqual(summarizeOffers(rows), {
    count: 4,
    pricedCount: 3,
    completeCount: 2,
    lowestCompletePrice: 200,
    currency: 'CNY',
    earliestDepartureAt: '2026-10-26T08:00:00',
    shortestMinutes: 120,
  });
});

test('summarizeOffers 混币种时不给最低价', () => {
  const summary = summarizeOffers([
    offer({ totalPrice: 100, priceComplete: true, currency: 'CNY' }),
    offer({ totalPrice: 100, priceComplete: true, currency: 'USD' }),
  ]);
  assert.equal(summary.lowestCompletePrice, null);
  assert.equal(summary.currency, null);
  assert.equal(summary.shortestMinutes, null); // 没有 durationMinutes 时不给伪造值
});

test('orderOffers 先按优先级，再按出发时间', () => {
  const rows = orderOffers([
    offer({ id: 'late-preferred', priorityRank: 0, departureAt: '2026-10-26T12:00:00', arrivalAt: '2026-10-26T14:00:00' }),
    offer({ id: 'early-unlisted', departureAt: '2026-10-26T08:00:00', arrivalAt: '2026-10-26T10:00:00' }),
  ]);
  assert.deepEqual(rows.map(row => row.id), ['late-preferred', 'early-unlisted']);
});

test('orderOffers 去重并按出发时间、同刻次价格排序', () => {
  const rows = orderOffers([
    offer({ id: 'b', departureAt: '2026-10-26T10:00:00', arrivalAt: '2026-10-26T12:00:00' }),
    offer({ id: 'a', departureAt: '2026-10-26T08:00:00', arrivalAt: '2026-10-26T10:00:00' }),
    offer({ id: 'a', departureAt: '2026-10-26T08:00:00', arrivalAt: '2026-10-26T10:00:00' }),
    offer({ id: 'c', departureAt: '2026-10-26T08:00:00', arrivalAt: '2026-10-26T10:00:00', totalPrice: 50 }),
  ]);
  assert.deepEqual(rows.map(row => row.id), ['c', 'a', 'b']);
});

test('filterTrains 按车次前缀与时间段过滤', () => {
  const rows = [
    { trainNumber: 'G1', departureAt: '2026-10-26T07:00:00' },
    { trainNumber: 'C1', departureAt: '2026-10-26T09:00:00' },
    { trainNumber: 'D1', departureAt: '2026-10-26T10:00:00' },
    { trainNumber: 'Z1', departureAt: '2026-10-26T12:00:00' },
  ];
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'G' }).map(row => row.trainNumber), ['G1', 'C1']);
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'GD' }).map(row => row.trainNumber), ['G1', 'C1', 'D1']);
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'O' }).map(row => row.trainNumber), []);
  // 12:00 是右开区间，不含 12 点
  assert.deepEqual(filterTrains(rows, { earliestStartTime: 9, latestStartTime: 12 }).map(row => row.trainNumber), ['C1', 'D1']);
});

test('filterTrains 的 F/S 依据车型信息，缺信息时不误杀', () => {
  const rows = [
    { trainNumber: 'G1', departureAt: '2026-10-26T08:00:00', trainFlags: ['复兴号'] },
    { trainNumber: 'G2', departureAt: '2026-10-26T08:30:00', trainFlags: ['和谐号'] },
    { trainNumber: 'G3', departureAt: '2026-10-26T09:00:00' },
  ];
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'F' }).map(row => row.trainNumber), ['G1', 'G3']);
});

test('orderOffers 支持显式排序字段与倒序', () => {
  const rows = [
    offer({ id: 'slow', durationMinutes: 300, totalPrice: 500 }),
    offer({ id: 'fast', durationMinutes: 100, totalPrice: 900 }),
    offer({ id: 'cheap', durationMinutes: 200, totalPrice: 300 }),
  ];
  assert.deepEqual(orderOffers(rows, { sortBy: 'price' }).map(row => row.id), ['cheap', 'slow', 'fast']);
  assert.deepEqual(orderOffers(rows, { sortBy: 'duration', sortReverse: true }).map(row => row.id), ['slow', 'cheap', 'fast']);
});

test('orderOffers 按价格排序时无价报价始终在最后', () => {
  const rows = [offer({ id: 'none', totalPrice: null, currency: null }), offer({ id: 'p', totalPrice: 100 })];
  assert.deepEqual(orderOffers(rows, { sortBy: 'price', sortReverse: true }).map(row => row.id), ['p', 'none']);
});

test('filterTrains 2026 新规按字头解释，G 不再包含 C', () => {
  const rows = [
    { trainNumber: 'G1', departureAt: '2026-12-25T08:00:00' },
    { trainNumber: 'C1', departureAt: '2026-12-25T09:00:00' },
    { trainNumber: 'X1', departureAt: '2026-12-25T10:00:00' },
    { trainNumber: 'S1', departureAt: '2026-12-25T11:00:00', trainFlags: ['智能动车组'] },
  ];
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'G', naming: 'next' }).map(row => row.trainNumber), ['G1']);
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'C', naming: 'next' }).map(row => row.trainNumber), ['C1']);
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'X', naming: 'next' }).map(row => row.trainNumber), ['X1']);
  // 新规 S 是市域字头，不再看车型标识
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'S', naming: 'next' }).map(row => row.trainNumber), ['S1']);
});

test('filterTrains 旧规 S 仍按智能动车组标识过滤', () => {
  const rows = [
    { trainNumber: 'G1', departureAt: '2026-10-26T08:00:00', trainFlags: ['智能动车组'] },
    { trainNumber: 'G2', departureAt: '2026-10-26T09:00:00', trainFlags: ['复兴号'] },
  ];
  assert.deepEqual(filterTrains(rows, { trainFilterFlags: 'S', naming: 'legacy' }).map(row => row.trainNumber), ['G1']);
});
