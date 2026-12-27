import { controllerFor } from '../providers/http-client.mjs';
import { otaBinDir, otaInstalled } from '../providers/local.mjs';
import { parseMcpResponse } from '../mcp-response.mjs';
import { recordUsage } from '../providers/usage.mjs';
import { assertQuota } from '../quota.mjs';
import { flyaiFlightInput } from '../../deploy/ota-mcp/flyai-options.mjs';

const endpoint = () => process.env.TRAVEL_OTA_MCP_URL;

export async function callOtaMcp(method, params = {}, { credentials = {}, fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  if (!endpoint()) throw new Error('OTA MCP 服务未配置');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (params.name?.startsWith('flyai_') && (credentials.flyai || process.env.FLYAI_API_KEY)) headers['X-FlyAI-Key'] = credentials.flyai || process.env.FLYAI_API_KEY;
  if (params.name?.startsWith('tuniu_') && (credentials.tuniu || process.env.TUNIU_API_KEY)) headers['X-Tuniu-Key'] = credentials.tuniu || process.env.TUNIU_API_KEY;
  const response = await fetchImpl(endpoint(), {
    method: 'POST', redirect: 'error', headers, signal: controllerFor(timeoutMs),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`OTA MCP HTTP ${response.status}`);
  const payload = parseMcpResponse(await response.text(), 1);
  if (payload.error?.code === -32029) {
    throw Object.assign(new Error('供应商限制访问，本次结果可能不完整'), { code: 'OTA_RESTRICTED' });
  }
  if (payload.error) throw new Error(`OTA MCP ${String(payload.error.code || 'error')}`);
  return payload.result;
}

export async function listOtaMcpTools(options = {}) {
  const result = await callOtaMcp('tools/list', {}, options);
  return Array.isArray(result?.tools) ? result.tools.map(tool => ({ name: tool.name, description: tool.description || '', inputSchema: tool.inputSchema })) : [];
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function mapCliCall(binary, args) {
  if (binary === 'flyai') {
    if (args[0] === 'search-poi') return ['flyai_search_poi', { city: option(args, '--city-name'), keyword: option(args, '--keyword') }];
    if (args[0] === 'search-flight') return ['flyai_search_flight', flyaiFlightInput(args)];
    if (args[0] === 'search-train') return ['flyai_search_train',
      { origin: option(args, '--origin'), destination: option(args, '--destination'), date: option(args, '--dep-date') }];
  }
  if (binary === 'tuniu' && args[0] === 'call') {
    const name = { 'flight.searchLowestPriceFlight': 'tuniu_search_flight', 'train.searchLowestPriceTrain': 'tuniu_search_train', 'ticket.query_cheapest_tickets': 'tuniu_search_ticket' }[`${args[1]}.${args[2]}`];
    if (name) return [name, JSON.parse(option(args, '-a') || '{}')];
  }
  throw new Error('未允许的 OTA MCP 工具');
}

async function readOta(name, input, options) {
  if (!endpoint()) {
    if (!otaInstalled) throw new Error('OTA 供应商未安装，请在工作区安装依赖或配置 TRAVEL_OTA_MCP_URL');
    const { callOtaTool } = await import('../../deploy/ota-mcp/server.mjs');
    return callOtaTool(name, input, {
      flyai: options.credentials?.flyai || process.env.FLYAI_API_KEY,
      tuniu: options.credentials?.tuniu || process.env.TUNIU_API_KEY,
    }, { binDir: otaBinDir, signal: controllerFor(options.timeoutMs ?? 20000) });
  }
  const result = await callOtaMcp('tools/call', { name, arguments: input }, options);
  if (result?.isError) throw new Error('OTA MCP 工具返回错误');
  const text = result?.content?.find(item => item.type === 'text')?.text;
  if (!text) throw new Error('OTA MCP 工具没有文本结果');
  return JSON.parse(text);
}

export async function runCli(binary, args, options = {}) {
  const provider = binary === 'flyai' ? 'flyai' : 'tuniu';
  assertQuota(provider);
  const startedAt = Date.now();
  try {
    const [name, input] = mapCliCall(binary, args);
    const value = await readOta(name, input, options);
    recordUsage(provider, { ok: true, ms: Date.now() - startedAt,
      count: Array.isArray(value?.data?.itemList) ? value.data.itemList.length : null });
    return value;
  } catch (error) {
    recordUsage(provider, { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}
