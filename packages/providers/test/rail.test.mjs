import test from 'node:test';
import assert from 'node:assert/strict';

import { searchRailTickets } from '../server/providers/rail12306.mjs';

process.env.TRAVEL_12306_MCP_URL = 'http://rail.test/mcp';

const row = {
  start_train_code: 'G1', train_no: 'G1',
  start_date: '2026-10-26', arrive_date: '2026-10-26',
  start_time: '08:00', arrive_time: '12:30',
  from_station: '深圳北', to_station: '北京西', lishi: '04:30',
  prices: [{ price: '1000', seat_name: '二等座', num: '有' }],
};

function recorder(calls) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const rows = body.params?.name === 'get-interline-tickets' ? [] : [row];
    const result = { content: [{ type: 'text', text: JSON.stringify(rows) }] };
    return Response.json({ result });
  };
}

test('searchRailTickets 透传筛选参数，关闭中转时只查直达', async () => {
  const calls = [];
  const offers = await searchRailTickets('深圳北', '北京西', '2026-10-26', {
    trainFilterFlags: 'G', earliestStartTime: 8, latestStartTime: 12,
    middleStation: '武汉', showWZ: true, includeTransfers: false,
  }, { fetchImpl: recorder(calls) });
  assert.equal(offers.length, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params.arguments, {
    date: '2026-10-26', fromStation: '深圳北', toStation: '北京西', format: 'json',
    trainFilterFlags: 'G', earliestStartTime: 8, latestStartTime: 12, limitedNum: 0,
  });
});

test('searchRailTickets 默认查中转并带上中转参数', async () => {
  const calls = [];
  await searchRailTickets('深圳北', '北京西', '2026-10-26', { middleStation: '武汉', showWZ: true }, { fetchImpl: recorder(calls) });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].params.name, 'get-interline-tickets');
  assert.equal(calls[1].params.arguments.middleStation, '武汉');
  assert.equal(calls[1].params.arguments.showWZ, true);
  assert.equal(calls[1].params.arguments.limitedNum, 10);
});

test('searchRailTickets 直达失败但中转成功时不抛错', async () => {
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.params.name === 'get-tickets') throw new Error('直达挂了');
    return Response.json({ result: { content: [{ type: 'text', text: '[]' }] } });
  };
  assert.deepEqual(await searchRailTickets('深圳北', '北京西', '2026-10-26', {}, { fetchImpl }), []);
});

test('searchRailTickets 新字头只客户端过滤，中转继续限制条数', async () => {
  const calls = [];
  await searchRailTickets('深圳北', '北京西', '2027-01-10', {
    trainFilterFlags: 'X', upstreamFlags: '', clientOnly: true,
  }, { fetchImpl: recorder(calls) });
  assert.equal(calls[0].params.arguments.trainFilterFlags, undefined);
  assert.equal(calls[0].params.arguments.limitedNum, 0);
  assert.equal(calls[1].params.arguments.limitedNum, 30);
});

test('12306 0.3.11 的 SSE 消息中跳过进度，读取对应请求的结果', async () => {
  const fetchImpl = async () => {
    const result = { content: [{ type: 'text', text: JSON.stringify([row]) }] };
    return new Response([
      'event: message', 'data: {"method":"notifications/progress"}', '',
      'event: message', 'data: ' + JSON.stringify({ id: 1, result }), '', '',
    ].join('\r\n'));
  };
  const offers = await searchRailTickets('深圳北', '北京西', '2026-10-26',
    { includeTransfers: false }, { fetchImpl });
  assert.equal(offers[0].trainNumber, 'G1');
});

test('直达响应过大、格式错误均作为失败处理，不能用中转空结果代替', async () => {
  for (const issue of [() => new Response('a'.repeat(4 * 1024 * 1024 + 1)),
    () => Response.json({ result: { content: [{ type: 'text', text: '{}' }] } })]) {
    const fetchImpl = async (_url, init) => JSON.parse(init.body).params.name === 'get-tickets'
      ? issue() : Response.json({ result: { content: [{ type: 'text', text: '[]' }] } });
    const failed = [];
    const result = await searchRailTickets('上海', '杭州', '2027-01-05', {},
      { fetchImpl, onPartial: part => failed.push(part) });
    assert.deepEqual(failed, ['direct']);
    assert.deepEqual(result, []);
  }
});
