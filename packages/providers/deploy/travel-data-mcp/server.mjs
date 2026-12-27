import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { withSignal } from '../../server/providers/http-client.mjs';
import { otaInstalled, railEntry } from '../../server/providers/local.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { tools, callLocalTool } from '../../server/tools.mjs';
export { tools };
import { credentialsFromHeaders } from '../../server/mcp-data/validation.mjs';
import { VERSION, healthInfo } from '../../server/version.mjs';
import { usageSnapshot } from '../../server/providers/usage.mjs';
import { mapkitAvailable } from '../../server/providers/mapkit.mjs';
import { quotaFor } from '../../server/quota.mjs';
import { checkRequest } from '../../server/http-guard.mjs';

const DIST = path.resolve(import.meta.dirname, '../../console/dist');
const HOST = process.env.HOST || '127.0.0.1';
const MAX_API_BODY = 256 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function respond(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(res.req?.method === 'HEAD' ? undefined : JSON.stringify(body));
}

function respondText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(res.req?.method === 'HEAD' ? undefined : text);
}

async function readBody(req, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('请求过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// 调试台走服务端注入：浏览器拿不到密钥，也不需要给 /mcp 加 CORS。
function credentialsFromEnv() {
  const map = { tuniu: 'TUNIU_API_KEY', dida: 'DIDA_API_KEY', flyai: 'FLYAI_API_KEY', duffel: 'DUFFEL_API_KEY' };
  return Object.fromEntries(Object.entries(map).flatMap(([name, key]) => process.env[key] ? [[name, process.env[key]]] : []));
}

function maskKey(value) {
  if (!value) return null;
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

const LIMITLESS = new Set(['rail12306', 'mapkit']);
const NO_LIMIT = { monthly: null, enforce: false, source: null, note: '无额度限制' };

function actionFor(provider) {
  return LIMITLESS.has(provider) ? NO_LIMIT : quotaFor(provider);
}

function keyStatus() {
  const usage = usageSnapshot();
  const definitions = [
    { provider: 'trip', label: 'Trip.com（运行时发现）', env: null, available: true },
    { provider: 'flyai', label: '飞猪 FlyAI', env: 'FLYAI_API_KEY', available: Boolean(process.env.TRAVEL_OTA_MCP_URL || otaInstalled) },
    { provider: 'tuniu', label: '途牛', env: 'TUNIU_API_KEY', available: Boolean(process.env.TRAVEL_OTA_MCP_URL || otaInstalled) },
    { provider: 'dida', label: '道旅', env: 'DIDA_API_KEY', available: true },
    { provider: 'duffel', label: 'Duffel', env: 'DUFFEL_API_KEY', available: true },
    { provider: 'amap', label: '高德地图', env: 'AMAP_API_KEY', available: true },
    { provider: 'mapkit', label: 'Apple MapKit', env: null, available: mapkitAvailable() },
    { provider: 'rail12306', label: '12306 MCP（社区）', env: null, available: Boolean(process.env.TRAVEL_12306_MCP_URL || railEntry) },
  ];
  return definitions.map(definition => {
    const value = definition.env ? process.env[definition.env] || '' : '';
    const configured = definition.env ? Boolean(value) : definition.available;
    const mode = definition.env === null ? 'keyless'
      : definition.provider === 'flyai' ? (value ? 'key' : 'trial')
        : value ? 'key' : 'missing';
    const quotaReason = definition.env === null ? '无需 Key，无额度概念'
      : definition.provider === 'amap' ? '高德配额在高德控制台查看（月配额）'
        : '供应商未提供额度查询接口';
    return {
      provider: definition.provider,
      label: definition.label,
      env: definition.env,
      available: definition.available,
      configured,
      mode,
      masked: maskKey(value),
      limit: actionFor(definition.provider),
      quota: { supported: false, reason: quotaReason },
      usage: usage[definition.provider] || null,
    };
  });
}

function serveStatic(res, pathname) {
  // /api/* 是接口前缀：没匹配到路由就该 404，不能掉进 SPA 兜底返回一个 200 的 HTML。
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  if (isApi) return respond(res, 404, { error: 'not_found' });
  if (!fs.existsSync(DIST)) return respondText(res, 503, '调试台还没构建：先运行 npm run console:build');
  let relative;
  try { relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname); }
  catch { return respondText(res, 400, 'bad path'); }
  let file = path.normalize(path.join(DIST, relative));
  if (file !== DIST && !file.startsWith(`${DIST}${path.sep}`)) return respond(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) return respondText(res, 503, '调试台还没构建：先运行 npm run console:build');
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
  res.end(fs.readFileSync(file));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    // HEAD 走和 GET 完全相同的路由（respond 里已经按 HEAD 丢掉 body），
    // 否则 HEAD /health 会掉进静态兜底，返回 text/html。
    const method = req.method === 'HEAD' ? 'GET' : req.method;

    const blocked = checkRequest(req);
    if (blocked) return respond(res, blocked.status, { ok: false, error: blocked.error });

    if (method === 'GET' && pathname === '/health') {
      return respond(res, 200, { ok: true, server: 'travel-data-mcp', ...healthInfo(), tools: tools.length });
    }

    const token = process.env.TRAVEL_MCP_TOKEN;
    if (token && (pathname === '/mcp' || pathname.startsWith('/api/'))) {
      const provided = Buffer.from(req.headers.authorization || '');
      const expected = Buffer.from('Bearer ' + token);
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return respond(res, 401, { ok: false, error: 'unauthorized' });
      }
    }
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    const execute = (...args) => withSignal(controller.signal, () => callLocalTool(...args));

    if (method === 'GET' && pathname === '/api/health') {
      return respond(res, 200, { ok: true, health: { server: 'travel-data-mcp', ...healthInfo(), tools: tools.length } });
    }

    if (method === 'GET' && pathname === '/api/keys') {
      return respond(res, 200, { ok: true, providers: keyStatus(),
        note: '调用次数为本服务内部统计（本月计数持久化在 .run/usage.json）；月上限与拦截开关在 config.yml，供应商真实剩余额度仍需到各自控制台查看。' });
    }

    if (method === 'POST' && pathname === '/api/call') {
      let raw, body;
      try {
        raw = await readBody(req, MAX_API_BODY);
        body = JSON.parse(raw);
      } catch (error) {
        return respond(res, 400, { ok: false, error: String(error?.message || 'bad_request').slice(0, 180) });
      }
      const tool = body?.tool;
      const args = body?.args;
      if (typeof tool !== 'string' || !tool) return respond(res, 400, { ok: false, error: 'tool 无效' });
      if (!args || typeof args !== 'object' || Array.isArray(args)) return respond(res, 400, { ok: false, error: 'args 无效' });
      if (!tools.some(item => item.name === tool)) return respond(res, 400, { ok: false, error: '不支持的工具' });
      const startedAt = performance.now();
      try {
        const value = await execute(tool, args, credentialsFromEnv());
        const json = { ...value, tookMs: Math.round(performance.now() - startedAt) };
        const text = JSON.stringify(json);
        return respond(res, 200, { ok: true, tool, args, tookMs: json.tookMs, status: 200,
          requestBytes: Buffer.byteLength(raw), responseBytes: Buffer.byteLength(text), json, text });
      } catch (error) {
        return respond(res, 200, { ok: false, tool, args, status: 500, error: String(error?.message || 'tool_failed').slice(0, 180),
          tookMs: Math.round(performance.now() - startedAt), requestBytes: Buffer.byteLength(raw), responseBytes: 0, json: null, text: '' });
      }
    }

    if (method !== 'POST' || pathname !== '/mcp') {
      if (pathname === '/mcp') return respond(res, 405, { error: 'method_not_allowed' });
      if (method === 'GET') return serveStatic(res, pathname);
      return respond(res, 404, { error: 'not_found' });
    }

    let message;
    try {
      message = JSON.parse(await readBody(req, 128 * 1024));
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') throw new Error('无效 MCP 请求');
      if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      const result = message.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'travel-data-mcp', version: VERSION } }
        : message.method === 'tools/list' ? { tools }
        : message.method === 'tools/call' ? await (async () => {
          const { name, arguments: args = {} } = message.params ?? {};
          const startedAt = performance.now();
          const value = await execute(name, args, credentialsFromHeaders(req.headers));
          const callResult = { ...value, tookMs: Math.round(performance.now() - startedAt) };
          return { content: [{ type: 'text', text: JSON.stringify(callResult) }], structuredContent: callResult, isError: false };
        })()
        : message.method === 'ping' ? {} : null;
      if (result === null) return respond(res, 200, { jsonrpc: '2.0', id: message.id ?? null, error: { code: -32601, message: 'method_not_found' } });
      return respond(res, 200, { jsonrpc: '2.0', id: message.id ?? null, result });
    } catch (error) {
      return respond(res, 200, { jsonrpc: '2.0', id: message?.id ?? null,
        error: { code: -32000, message: String(error?.message || 'tool_failed').slice(0, 180) } });
    }
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  createServer().listen(Number(process.env.PORT || 4179), HOST);
}
