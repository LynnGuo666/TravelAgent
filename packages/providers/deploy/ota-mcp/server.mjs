import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { flyaiFlightArgs, flyaiFlightProperties } from './flyai-options.mjs';

const PORT = Number(process.env.PORT || 4176);
const HOST = process.env.HOST || '127.0.0.1';
// 容器内是 /app/node_modules/.bin；本机直跑时用 OTA_BIN_DIR 指到仓库内的依赖目录。
const BIN_DIR = process.env.OTA_BIN_DIR || '/app/node_modules/.bin';
const MAX_BODY = 128 * 1024;
const MAX_OUTPUT = 2_000_000;
const VERSION = process.env.TRAVEL_MCP_VERSION || (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0-dev'; }
  catch { return '0.0.0-dev'; }
})();
const REVISION = process.env.TRAVEL_MCP_REVISION || null;
const STARTED_AT = new Date().toISOString();
const healthInfo = () => ({ version: VERSION, ...(REVISION ? { revision: REVISION } : {}),
  pid: process.pid, startedAt: STARTED_AT, uptimeSeconds: Math.round(process.uptime()) });
const timeRange = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;
const tools = [
  { name: 'flyai_search_flight', description: '飞猪 FlyAI 只读机票查询，返回供应商航班、时刻和其提供的票价。', inputSchema: { type: 'object', properties: { origin: { type: 'string' }, destination: { type: 'string' }, date: { type: 'string' }, ...flyaiFlightProperties }, required: ['origin', 'destination', 'date'] } },
  { name: 'flyai_search_train', description: '飞猪 FlyAI 只读火车票查询，返回车次、时刻；遮蔽价格保持未知。', inputSchema: { type: 'object', properties: { origin: { type: 'string' }, destination: { type: 'string' }, date: { type: 'string' } }, required: ['origin', 'destination', 'date'] } },
  { name: 'flyai_search_poi', description: '飞猪 FlyAI 只读景点/门票地点查询，返回匹配的地点和门票信息。', inputSchema: { type: 'object', properties: { city: { type: 'string' }, keyword: { type: 'string' } }, required: ['city'] } },
  { name: 'tuniu_search_flight', description: '途牛 flight.searchLowestPriceFlight 只读国内机票查询；需要途牛认证。', inputSchema: { type: 'object', properties: {
    departureCityName: { type: 'string' }, arrivalCityName: { type: 'string' }, departureDate: { type: 'string' },
    searchType: { type: 'string', enum: ['TIME', 'TRANSFER'], description: '按起飞时间查询或查询中转航班，省略时查低价。' },
    departureTime: { type: 'string', pattern: timeRange.source, description: '仅 TIME 模式，起飞时间范围 HH:mm-HH:mm。' },
  }, required: ['departureCityName', 'arrivalCityName', 'departureDate'] } },
  { name: 'tuniu_search_train', description: '途牛 train.searchLowestPriceTrain 只读火车票查询；需要途牛认证。', inputSchema: { type: 'object', properties: { departureCityName: { type: 'string' }, arrivalCityName: { type: 'string' }, departureDate: { type: 'string' } }, required: ['departureCityName', 'arrivalCityName', 'departureDate'] } },
  { name: 'tuniu_search_ticket', description: '途牛 ticket.query_cheapest_tickets 只读景区门票查询；需要途牛认证。', inputSchema: { type: 'object', properties: { scenic_name: { type: 'string' }, depart_date: { type: 'string' } }, required: ['scenic_name'] } },
];
const definitions = new Map(tools.map(tool => [tool.name, tool]));

function clean(value, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.trimStart().startsWith('-') || /[\x00-\x1f]/.test(value)) throw new Error('无效工具参数');
  return value.trim();
}

function commandFor(name, args) {
  if (!definitions.has(name) || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('不支持的工具');
  if (name === 'flyai_search_poi') return ['flyai', ['search-poi', '--city-name', clean(args.city), ...(args.keyword ? ['--keyword', clean(args.keyword)] : [])]];
  if (name.startsWith('flyai_')) {
    const flight = name === 'flyai_search_flight';
    return ['flyai', [flight ? 'search-flight' : 'search-train', '--origin', clean(args.origin), '--destination', clean(args.destination),
      '--dep-date', clean(args.date, 10), ...(flight ? flyaiFlightArgs(args) : ['--sort-type', '3'])]];
  }
  const server = { tuniu_search_flight: 'flight', tuniu_search_train: 'train', tuniu_search_ticket: 'ticket' }[name];
  const tool = { flight: 'searchLowestPriceFlight', train: 'searchLowestPriceTrain', ticket: 'query_cheapest_tickets' }[server];
  const input = server === 'ticket'
    ? { scenic_name: clean(args.scenic_name), ...(args.depart_date ? { depart_date: clean(args.depart_date, 10) } : {}) }
    : { departureCityName: clean(args.departureCityName), arrivalCityName: clean(args.arrivalCityName), departureDate: clean(args.departureDate, 10) };
  if (server === 'flight') {
    if (args.searchType === 'TIME') {
      const range = clean(args.departureTime, 11);
      if (!timeRange.test(range) || range.slice(0, 5) > range.slice(6)) throw new Error('无效起飞时间范围');
      input.searchType = 'TIME';
      input.departureTime = range;
    } else {
      if (args.departureTime !== undefined) throw new Error('仅时间查询可指定起飞时间');
      if (args.searchType === 'TRANSFER') input.searchType = 'TRANSFER';
      else if (args.searchType !== undefined) throw new Error('无效机票查询模式');
    }
  }
  return ['tuniu', ['call', server, tool, '-a', JSON.stringify(input)]];
}

// Both the in-process adapter and the optional HTTP service use this same
// read-only allowlist. Never let a model choose a binary or arbitrary CLI flags.
export function callOtaTool(name, input, credentials, { binDir = BIN_DIR, signal } = {}) {
  const [binary, args] = commandFor(name, input);
  signal?.throwIfAborted();
  const keys = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ', 'SystemRoot', 'NODE_EXTRA_CA_CERTS',
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'];
  const env = Object.fromEntries(keys.flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
  if (binary === 'flyai' && credentials.flyai) env.FLYAI_API_KEY = credentials.flyai;
  if (binary === 'tuniu' && credentials.tuniu) env.TUNIU_API_KEY = credentials.tuniu;
  return new Promise((resolve, reject) => {
    const child = spawn(`${binDir}/${binary}`, args, { shell: false, env, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 18000);
    let stdout = '';
    // 仅识别访问限制的状态码。供应商错误流可能包含请求或凭据，禁止透传或记录。
    let statusLine = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      if (statusLine.length < 100) statusLine += chunk.slice(0, 100 - statusLine.length);
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT) child.kill('SIGKILL');
    });
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      if (code && /\bHTTP (?:403|429)\b/i.test(statusLine)) {
        return reject(Object.assign(new Error('供应商限制访问，本次结果可能不完整'), { code: 'OTA_RESTRICTED' }));
      }
      if (code !== 0 || stdout.length > MAX_OUTPUT) return reject(new Error(`${binary} 查询失败（${code ?? '超时'}）`));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('供应商返回非 JSON')); }
    });
  });
}

// 与 server/http-guard.mjs 保持同一套规则。两个 deploy 目录各自是独立的 Docker 构建上下文，
// import 不到仓库根的 server/，所以这里内联一份，改动时两边一起改。
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::', '']);

function hostnameOf(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase();
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    return end > 0 ? text.slice(1, end) : '';
  }
  return text.split(':')[0];
}

function isHostAllowed(header) {
  const configured = String(process.env.TRAVEL_ALLOWED_HOSTS || '')
    .split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  return (configured.length ? new Set(configured) : LOOPBACK_HOSTS).has(hostnameOf(header));
}

function isOriginAllowed(origin, host) {
  if (origin === undefined || origin === null) return true;
  let parsed;
  try { parsed = new URL(String(origin)); } catch { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return parsed.host.toLowerCase() === String(host || '').toLowerCase();
}

// 挡住 CSRF 和 DNS rebinding：POST 必须是 application/json 且 Origin（若有）与 Host 同源。
function checkRequest(req) {
  const headers = req.headers || {};
  if (!isHostAllowed(headers.host)) return { status: 403, error: 'host_not_allowed' };
  if (req.method !== 'POST') return null;
  if (!isOriginAllowed(headers.origin, headers.host)) return { status: 403, error: 'origin_not_allowed' };
  if (!/^application\/json\s*(;|$)/i.test(String(headers['content-type'] || '').trim())) {
    return { status: 415, error: 'content_type_must_be_application_json' };
  }
  return null;
}

function response(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

// 按字节累积再统一解码：逐块 chunk.toString() 会在块边界切坏多字节 UTF-8（中文城市名）。
export async function readBody(req, limit = MAX_BODY) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('请求过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const blocked = checkRequest(req);
    if (blocked) return response(res, blocked.status, { error: blocked.error });
    if (req.method === 'GET' && req.url === '/health') return response(res, 200, { ok: true, server: 'travel-ota-mcp', ...healthInfo(), tools: tools.length });
    if (req.method !== 'POST' || req.url !== '/mcp') return response(res, 404, { error: 'not_found' });
    // 失败时也要回传请求 id，否则 JSON-RPC 客户端匹配不上，只能等到超时。
    let id = null;
    try {
      const message = JSON.parse(await readBody(req));
      id = message?.id ?? null;
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') throw new Error('无效 MCP 请求');
      if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      const result = message.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'travel-ota-mcp', version: VERSION } }
        : message.method === 'tools/list' ? { tools }
        : message.method === 'tools/call' ? await (async () => {
          const value = await callOtaTool(message.params?.name, message.params?.arguments, { flyai: req.headers['x-flyai-key'], tuniu: req.headers['x-tuniu-key'] });
          return { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false };
        })()
        : message.method === 'ping' ? {} : null;
      if (result === null) return response(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'method_not_found' } });
      return response(res, 200, { jsonrpc: '2.0', id, result });
    } catch (error) {
      return response(res, 200, { jsonrpc: '2.0', id, error: { code: error.code === 'OTA_RESTRICTED' ? -32029 : -32000,
        message: String(error.message || 'tool_failed').slice(0, 180) } });
    }
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  createServer().listen(PORT, HOST);
}
