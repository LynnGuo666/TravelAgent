import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createProviders } from '../index.mjs';
import { createServer, tools } from '../deploy/travel-data-mcp/server.mjs';
import { queryTrip, TRIP_MCP_URL } from '../server/providers/trip.mjs';
import { callOtaTool } from '../deploy/ota-mcp/server.mjs';

test('本机和 HTTP 网关共享只读工具目录，不暴露密钥或写操作', () => {
  const native = createProviders({ credentials: { dida: 'secret-value' } });
  assert.equal(native.length, 10);
  assert.deepEqual(native.map(t => t.name), tools.map(t => t.name));
  assert.ok(native.every(tool => /^travel_(search_|map_|trip_)/.test(tool.name) && tool.inputSchema.type === 'object'));
  assert.ok(!JSON.stringify(native).includes('secret-value'));
  assert.throws(() => callOtaTool('tuniu_create_ticket_order', {}, {}), /不支持/);
  assert.throws(() => callOtaTool('flyai_search_poi', { city: '--help' }, {}), /无效/);
});

test('本机工具响应取消信号，避免已经中止的调用发出请求', async () => {
  const [tool] = createProviders({ baseUrl: null });
  await assert.rejects(tool.execute({}, AbortSignal.abort()), { name: 'AbortError' });
});

test('HTTP 网关检查凭据并用结构化字段返回结果', async () => {
  const previous = process.env.TRAVEL_MCP_TOKEN;
  process.env.TRAVEL_MCP_TOKEN = 'test-gateway-token';
  const server = createServer();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const baseUrl = 'http://127.0.0.1:' + server.address().port;
    const getTool = options => createProviders({ baseUrl, ...options }).find(tool => tool.name === 'travel_search_attractions');
    const input = { city: '杭州', places: [] };
    await assert.rejects(getTool({ gatewayToken: 'other' }).execute(input), /HTTP 401/);
    const result = await getTool({}).execute(input);
    assert.equal(result.ok, true);
    assert.equal(result.count, 0);
    assert.equal(result.query.city, '杭州');
    assert.ok(!Number.isNaN(Date.parse(result.queriedAt)));
  } finally {
    if (previous === undefined) delete process.env.TRAVEL_MCP_TOKEN;
    else process.env.TRAVEL_MCP_TOKEN = previous;
    await new Promise(resolve => server.close(resolve));
  }
});

function mockTrip(tools, calls) {
  return async (url, { body, headers, redirect }) => {
    assert.equal(url, TRIP_MCP_URL);
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, undefined);
    const message = JSON.parse(body);
    calls.push(message.method);
    const reply = result => Response.json({ id: message.id, jsonrpc: '2.0', result });
    if (message.method === 'initialize') return Response.json({
      id: message.id, jsonrpc: '2.0', result: { protocolVersion: '2025-06-18' },
    }, { headers: { 'mcp-session-id': 'private-session-id' } });
    assert.equal(headers['Mcp-Session-Id'], 'private-session-id');
    assert.equal(headers['MCP-Protocol-Version'], '2025-06-18');
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (message.method === 'tools/list') return reply({ tools });
    assert.equal(message.params.name, 'search_hotels');
    return reply({ structuredContent: { results: [{ name: 'Example' }] } });
  };
}

test('Trip.com 未开放搜索时不重试或伪造空库存', async () => {
  const calls = [];
  const result = await queryTrip({ tool: 'search_hotels', input: {} }, mockTrip([], calls));
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/list']);
  assert.equal(result.available, false);
  assert.equal(result.ok, false);
  assert.match(result.warnings[0], /暂未开放/);
});

test('Trip.com 只允许已发现且只读的查询，不透出 MCP 会话', async () => {
  const calls = [];
  const rpc = mockTrip([
    { name: 'search_hotels', inputSchema: { required: ['stay'] } },
    { name: 'search_trains', annotations: { destructiveHint: true } },
    { name: 'buy' },
  ], calls);
  const result = await queryTrip(null, rpc);
  assert.deepEqual(result.tools.map(t => t.name), ['search_hotels']);
  await assert.rejects(queryTrip({ tool: 'buy', input: {} }, rpc), /无效/);
  await assert.rejects(queryTrip({ tool: 'search_hotels', input: {} }, rpc), /缺少参数/);
  const hotels = await queryTrip({ tool: 'search_hotels', input: { stay: {} } }, rpc);
  assert.deepEqual(hotels.data, { results: [{ name: 'Example' }] });
  assert.equal(calls.filter(m => m === 'tools/call').length, 1);
  assert.equal(hotels.priceComplete, false);
  assert.ok(!JSON.stringify(hotels).includes('private-session-id'));
});
