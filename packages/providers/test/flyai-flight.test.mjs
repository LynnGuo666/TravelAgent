import test from 'node:test';
import assert from 'node:assert/strict';
import { flyaiFlightArgs, flyaiFlightInput } from '../deploy/ota-mcp/flyai-options.mjs';
import { searchFlyai } from '../server/ota/flyai.mjs';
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
