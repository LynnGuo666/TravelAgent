import test from 'node:test';
import assert from 'node:assert/strict';
import { flyaiFlightArgs, flyaiFlightInput } from '../deploy/ota-mcp/flyai-options.mjs';
import { normalizeFlyaiTransport, searchFlyai } from '../server/ota/flyai.mjs';
import { runCli } from '../server/ota/run-cli.mjs';

const route = { origin: '深圳', destination: '成都', date: '2027-01-08' };
const flight = (runner, filters) => searchFlyai('flight', route.origin, route.destination, route.date, runner, filters);
const empty = { status: 0, data: { itemList: [] } };

test('机票出发小时包含上下界，直飞晚班筛选经 OTA MCP 往返保留，默认仍按低价排序', async () => {
  assert.deepEqual(flyaiFlightArgs(route), ['--sort-type', '3']);
  const filters = { flightMode: 'direct', startHour: 20, endHour: 20, sortType: 7 };
  const options = ['--sort-type', '7', '--journey-type', '1', '--dep-hour-start', '20', '--dep-hour-end', '20'];
  const previous = process.env.TRAVEL_OTA_MCP_URL;
  process.env.TRAVEL_OTA_MCP_URL = 'https://example.invalid/mcp';
  try {
    const result = await flight((binary, args) => runCli(binary, args, {
      fetchImpl: async (_, { body }) => {
        const { params } = JSON.parse(body);
        assert.equal(params.name, 'flyai_search_flight');
        assert.deepEqual(params.arguments, { ...route, ...filters });
        assert.deepEqual(flyaiFlightArgs(params.arguments), options);
        return Response.json({ id: 1, result: { content: [{ type: 'text', text: JSON.stringify(empty) }] } });
      },
    }), filters);
    assert.deepEqual(result, []);
  } finally {
    if (previous === undefined) delete process.env.TRAVEL_OTA_MCP_URL;
    else process.env.TRAVEL_OTA_MCP_URL = previous;
  }
});

test('中转、零点和最晚小时传给机票，火车不附加机票条件', async () => {
  const filters = { flightMode: 'transfer', startHour: 0, endHour: 23, sortType: 4 };
  const base = ['--origin', route.origin, '--destination', route.destination, '--dep-date', route.date];
  await flight(async (binary, args) => {
    assert.equal(binary, 'flyai');
    assert.deepEqual(args, ['search-flight', ...base, '--sort-type', '4', '--journey-type', '2',
      '--dep-hour-start', '0', '--dep-hour-end', '23']);
    assert.deepEqual(flyaiFlightInput(args), { ...route, ...filters });
    return empty;
  }, filters);
  await searchFlyai('train', route.origin, route.destination, route.date, async (_, args) => {
    assert.deepEqual(args, ['search-train', ...base, '--sort-type', '3']);
    return empty;
  }, filters);
});

test('机票筛选拒绝非白名单参数、错误类型、越界与逆序小时', () => {
  for (const input of [{ extra: 'ignored' }, { flightMode: '--help' }, { flightMode: 'toString' },
    { startHour: -1 }, { endHour: 24 }, { startHour: 1.5 }, { startHour: 8, endHour: 7 },
    { sortType: '3' }, { sortType: 0 }, { sortType: 9 }, { sortType: null }]) {
    assert.throws(() => flyaiFlightArgs({ ...route, ...input }), /无效飞猪机票/);
  }
  for (const args of [['--unexpected', '1'], ['--journey-type', '0'], ['--sort-type', ''],
    ['--dep-hour-start', '24'], ['--dep-hour-end', '0', '--dep-hour-end', '1']]) {
    assert.throws(() => flyaiFlightInput(['search-flight', ...args]), /无效飞猪机票/);
  }
});

test('只有飞猪机票已确认的范围内无票响应视为空结果，保留鉴权与其他业务错误', async () => {
  const noFlights = { status: 1, data: null, message: '机票：本次查询范围内暂无票源' };
  assert.deepEqual(await flight(async () => noFlights), []);
  for (const response of [{ ...noFlights, status: 403 }, { ...noFlights, message: '鉴权失败' }, null]) {
    await assert.rejects(flight(async () => response), /飞猪查询失败/);
  }
  await assert.rejects(searchFlyai('train', '深圳', '成都', route.date, async () => noFlights), /飞猪查询失败/);
});

const first = {
  marketingTransportName: '国航', marketingTransportNo: 'CA3639',
  depStationCode: 'SZX', depStationName: '宝安国际机场', depDateTime: '2027-01-08 08:50:00',
  arrStationCode: 'YCU', arrStationShortName: '运城', arrDateTime: '2027-01-08 11:30:00',
};
const next = {
  marketingTransportName: '国航', marketingTransportNo: 'CA2702',
  depStationCode: 'YCU', depStationName: '运城机场', depDateTime: '2027-01-08 14:55:00',
  arrStationCode: 'TFU', arrStationName: '天府国际机场', arrDateTime: '2027-01-08 17:00:00',
};
const journey = (...segments) => ({ journeys: [{ segments }] });

test('同日转机逐段保留当地起降时间和机场，跨窗口 ID 稳定且与隔日转机分开', () => {
  const today = journey(first, next);
  const tomorrow = journey(first, { ...next, depDateTime: '2027-01-09 14:55:00', arrDateTime: '2027-01-09 17:00:00' });
  const [sameDay, later] = normalizeFlyaiTransport([today, tomorrow], 'flight');
  const [changedOrder] = normalizeFlyaiTransport([tomorrow, today], 'flight');
  assert.equal(later.id, changedOrder.id);
  assert.notEqual(sameDay.id, later.id);
  assert.equal(sameDay.flightNumber, 'CA3639 · CA2702');
  assert.equal(sameDay.stops, 1);
  assert.equal(sameDay.flightSegments[0].arrivalAirport, '运城');
  assert.deepEqual(sameDay.flightSegments.map(s => [s.marketingCarrierCode, s.operatingCarrierCode,
    s.departureCode, s.departureAt, s.arrivalCode, s.arrivalAt]), [
    ['CA', null, 'SZX', '2027-01-08T08:50:00', 'YCU', '2027-01-08T11:30:00'],
    ['CA', null, 'YCU', '2027-01-08T14:55:00', 'TFU', '2027-01-08T17:00:00'],
  ]);
});

test('缺失或倒置的同机场换乘排除，单航班经停不拆成换乘', () => {
  const rows = normalizeFlyaiTransport([
    journey({ ...first, arrDateTime: null }, next),
    journey(first, { ...next, depDateTime: '2027-01-08 11:25:00' }),
    journey({ ...first, stopInfos: [{ duration: 25 }] }),
  ], 'flight');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].flightSegments.length, 1);
  assert.equal(rows[0].stops, 1);
});
