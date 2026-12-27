import { parseMcpResponse } from '../mcp-response.mjs';
import { controllerFor } from './http-client.mjs';
import { recordUsage } from './usage.mjs';
import { assertQuota } from '../quota.mjs';

export const TRIP_MCP_URL = 'https://ext-agent-api.trip.com/mcp';
// Only the official, read-only query endpoints. An upstream addition must not
// silently grant the model purchasing or account-management capabilities.
const SEARCH_TOOLS = ['search_hotels', 'search_flights', 'search_trains', 'search_car_rentals'];
export const tripTools = [
  {
    name: 'travel_trip_discover',
    description: '获取 Trip.com 当前开放的只读查询工具和参数格式。空工具列表表示暂时停服，不能推断为无票。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'travel_trip_search',
    description: '按 travel_trip_discover 的工具及其参数查询 Trip.com。仅可提交公开旅行条件，不提交身份、联系方式、密钥或其他隐私信息。结果由用户在 Trip.com 最终确认。',
    inputSchema: { type: 'object', properties: {
      tool: { type: 'string', enum: SEARCH_TOOLS }, input: { type: 'object', description: '按发现结果中的 inputSchema 填写' },
    }, required: ['tool', 'input'], additionalProperties: false },
  },
];

async function connect(fetchImpl) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  let requestId = 0;
  async function rpc(method, params, notify = false) {
    const id = notify ? undefined : ++requestId;
    const response = await fetchImpl(TRIP_MCP_URL, {
      method: 'POST', headers, redirect: 'error', signal: controllerFor(15000),
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!response.ok) throw new Error(`Trip.com ${method} HTTP ${response.status}`);
    const session = response.headers.get('mcp-session-id');
    if (session) headers['Mcp-Session-Id'] = session;
    const body = await response.text();
    if (notify) return;
    if (body.length > 2_000_000) throw new Error('Trip.com 响应过大');
    const reply = parseMcpResponse(body, id);
    if (!reply?.result || reply.id !== id) throw new Error(`Trip.com ${method} 响应无效`);
    return reply.result;
  }
  const info = await rpc('initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'travel-agent', version: '1.0.0' },
  });
  headers['MCP-Protocol-Version'] = info.protocolVersion;
  await rpc('notifications/initialized', {}, true);
  const { tools } = await rpc('tools/list', {});
  if (!Array.isArray(tools)) throw new Error('Trip.com 工具列表无效');
  return { rpc, tools: tools.filter(tool => SEARCH_TOOLS.includes(tool.name) && tool.annotations?.readOnlyHint !== false
    && !tool.annotations?.destructiveHint).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
}

export async function queryTrip(args = null, fetchImpl = fetch) {
  if (args !== null && (!SEARCH_TOOLS.includes(args?.tool) || !args.input || typeof args.input !== 'object'
    || Array.isArray(args.input) || JSON.stringify(args.input).length > 16384)) throw new Error('Trip.com 查询参数无效');
  assertQuota('trip');
  const start = Date.now();
  try {
    const { rpc, tools } = await connect(fetchImpl);
    const schema = tools.find(item => item.name === args?.tool);
    if (!tools.length || (args && !schema)) {
      recordUsage('trip', { ok: false, ms: Date.now() - start, error: '当前未开放所需工具' });
      return { ok: false, provider: 'Trip.com', available: false, tools,
        warnings: ['Trip.com 暂未开放所需搜索工具。没有查询库存，请使用其他来源。'] };
    }
    if (!args) {
      recordUsage('trip', { ok: true, ms: Date.now() - start });
      return { ok: true, provider: 'Trip.com', available: true, tools };
    }
    for (const key of schema.inputSchema?.required ?? []) {
      if (!Object.hasOwn(args.input, key)) throw new Error(`Trip.com 缺少参数 ${key}`);
    }
    const result = await rpc('tools/call', { name: args.tool, arguments: args.input });
    if (result.isError) throw new Error('Trip.com 目前无法完成该查询');
    const data = result.structuredContent ?? result.content?.filter(item => item.type === 'text').map(item => item.text);
    if (!data) throw new Error('Trip.com 结果格式无效');
    recordUsage('trip', { ok: true, ms: Date.now() - start });
    return { ok: true, available: true, provider: 'Trip.com', tool: args.tool, data, priceComplete: false,
      priceBasis: 'Trip.com 原始查询结果，币种、税费与适用条件须单独核实' };
  } catch (error) {
    recordUsage('trip', { ok: false, ms: Date.now() - start, error: error.message });
    throw error;
  }
}
