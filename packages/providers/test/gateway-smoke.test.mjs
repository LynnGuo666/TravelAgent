import test from 'node:test';
import assert from 'node:assert/strict';
import { requestSample, sampleCount } from '../scripts/gateway-sample.mjs';

const call = name => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name } });
const payload = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const response = result => ({ jsonrpc: '2.0', id: 2, result });
const env = { DIDA_API_KEY: 'fixture-dida', TRAVEL_MCP_TOKEN: 'fixture-gateway' };

test('网关自检凭据只发给对应的回环服务，禁用重定向，聚合层可使用自身配置', async () => {
  const seen = [];
  const request = async (url, { headers, redirect }) => {
    seen.push([url, redirect, headers.Authorization, headers['X-Dida-Key']]);
    return Response.json(response({}));
  };
  for (const [service, tool] of [['rail', 'get-station-code-of-citys'], ['dida', 'dida_search_hotels'],
    ['data', 'travel_search_stays'], ['data', 'travel_search_transport']]) {
    await requestSample(service, call(tool), { request, env });
  }
  await requestSample('dida', { id: 2, method: 'tools/list' }, { request, env });
  await requestSample('data', call('travel_search_stays'), { request, env: {} });
  await assert.rejects(requestSample('dida', call('dida_search_hotels'), { request, env: {} }), /未配置/);
  await assert.rejects(requestSample('https://example.invalid:4179/', call('travel_search_stays'), { request, env }), /未知/);
  assert.deepEqual(seen, [
    ['http://127.0.0.1:4177/mcp', 'error', undefined, undefined],
    ['http://127.0.0.1:4178/mcp', 'error', undefined, 'fixture-dida'],
    ['http://127.0.0.1:4179/mcp', 'error', 'Bearer fixture-gateway', 'fixture-dida'],
    ['http://127.0.0.1:4179/mcp', 'error', 'Bearer fixture-gateway', undefined],
    ['http://127.0.0.1:4178/mcp', 'error', undefined, undefined],
    ['http://127.0.0.1:4179/mcp', 'error', undefined, undefined],
  ]);
});

test('网关自检识别 HTTP、空响应和 MCP 错误，隐藏原始响应与异常', async () => {
  const run = request => requestSample('data', call('travel_search_stays'), { env, request });
  const secret = env.DIDA_API_KEY;
  for (const [request, pattern] of [
    [() => { throw new Error(secret); }, /连接失败/],
    [() => new Response(secret, { status: 401 }), /HTTP 401/],
    [() => new Response(''), /空响应/],
    [() => new Response(secret), /无法解析/],
    [() => Response.json({ ...response({}), id: 4 }), /编号不匹配/],
    [() => Response.json({ ...response({}), error: { message: secret } }), /调用失败/],
    [() => Response.json(response({ isError: true, ...payload(secret) })), /调用失败/],
  ]) {
    await assert.rejects(run(request), error => pattern.test(error.message) && !error.message.includes(secret));
  }
  const data = payload({ ok: true });
  assert.deepEqual(await run(() => new Response('data: ' + JSON.stringify(response(data)) + '\n\n')), data);
});

test('车站样例要求上海和杭州各自匹配对应名称和代码', () => {
  const 上海 = { station_code: 'SHH', station_name: '上海' };
  const 杭州 = { station_code: 'HZH', station_name: '杭州' };
  assert.equal(sampleCount('rail', payload({ 上海, 杭州, extra: true })), 2);
  for (const value of [{ count: 2 }, { 上海 }, { 上海, 杭州: 上海 }, { 上海, 杭州: { ...杭州, station_code: 'SHH' } }])
    assert.throws(() => sampleCount('rail', payload(value)), /车站/);
});

test('酒店样例要求可识别结果，区分未配置、空列表和错误计数', () => {
  const hotel = { name: '南山酒店', hotelId: 42 };
  const stay = { name: '南山酒店', id: '42' };
  assert.equal(sampleCount('dida', payload({ hotelInformationList: [hotel, null, {}] })), 1);
  assert.equal(sampleCount('data', payload({ ok: true, count: 1, hotels: [stay] })), 1);
  for (const [service, value, pattern] of [
    ['dida', { success: false, hotelInformationList: [hotel] }, /查询失败/],
    ['dida', { hotelInformationList: [] }, /未返回酒店/],
    ['dida', { hotelInformationList: [{ hotelId: 42 }, { name: '无编号' }] }, /可识别/],
    ['data', { ok: false, configured: false, hotels: [] }, /未配置/],
    ['data', { ok: true, count: 2 }, /缺少酒店列表/],
    ['data', { ok: true, count: 1, hotels: [] }, /不匹配/],
    ['data', { ok: true, count: 0, hotels: [] }, /未返回酒店/],
    ['data', { ok: true, count: 2, hotels: [{ ...stay, id: 'dida-0' }, { ...stay, name: '未命名酒店' }] }, /可识别/],
  ]) assert.throws(() => sampleCount(service, payload(value)), pattern);
});
