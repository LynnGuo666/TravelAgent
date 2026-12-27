import { tools, callLocalTool, createLocalCaller, describeTool } from './server/tools.mjs';
import { resolvePolicy } from './server/source-policy.mjs';
import { withSignal } from './server/providers/http-client.mjs';
import { parseMcpResponse } from './server/mcp-response.mjs';
import { resolveTransportDates } from './server/mcp-data/transport.mjs';
import { flightFilters } from './server/mcp-data/flights.mjs';

export { mapkitAvailable } from './server/providers/mapkit.mjs';

async function callGateway(url, name, args, signal, token) {
  // 旧网关会忽略不认识的参数。发出请求前先拒绝错误时限，再核对网关实际采用的条件。
  const arriveBy = name === 'travel_search_transport' && args?.arriveBy !== undefined
    ? resolveTransportDates(args).arriveBy : undefined;
  const air = name === 'travel_search_transport' && args ? flightFilters(args) : {};
  const response = await fetch(url, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (!response.ok) throw new Error(`旅行数据网关 HTTP ${response.status}`);
  const reply = parseMcpResponse(await response.text(), 1);
  if (!reply?.result || reply.id !== 1 || reply.result.isError) throw new Error('旅行数据网关查询失败，不能据此判断余票');
  const value = reply.result.structuredContent ?? JSON.parse(reply.result.content?.find(item => item.type === 'text')?.text);
  if (!value?.queriedAt) throw new Error('网关未返回查询时间，无法确认报价口径，请升级旅行数据网关');
  if (arriveBy && value.query?.arriveBy !== arriveBy) {
    throw new Error('网关未确认最晚到达时间 arriveBy，无法采用本次结果，请升级旅行数据网关');
  }
  if (Object.entries(air).some(([field, expected]) => value.query?.[field] !== expected)) {
    throw new Error('网关未确认航司或航班类型，无法采用本次结果，请升级旅行数据网关');
  }
  return value;
}

export function createProviders({ baseUrl = process.env.TRAVEL_MCP_BASE, credentials = {}, policy,
  gatewayToken = process.env.TRAVEL_MCP_TOKEN, timeoutMs = 90000 } = {}) {
  const activePolicy = resolvePolicy(policy);
  const endpoint = baseUrl ? new URL(baseUrl) : null;
  if (endpoint && activePolicy) throw new Error('远程旅行数据网关不支持自定义来源策略，请改用本地工具集');
  const executeLocal = activePolicy ? createLocalCaller(activePolicy) : callLocalTool;
  if (endpoint && !endpoint.pathname.endsWith('/mcp')) endpoint.pathname = endpoint.pathname.replace(/\/$/, '') + '/mcp';
  return tools.map(definition => ({
    ...describeTool(definition, activePolicy),
    async execute(args, signal) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const current = signal ? AbortSignal.any([signal, timeout]) : timeout;
      return withSignal(current, () => endpoint
        ? callGateway(endpoint, definition.name, args, current, gatewayToken)
        : executeLocal(definition.name, args, credentials));
    },
  }));
}
