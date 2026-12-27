// 浏览器可以直接打到这里（调试台和 /api/* 同源），所以必须自己挡住两类攻击：
//   1. CSRF：任意网页用 simple request（text/plain）POST 到 127.0.0.1，浏览器不预检就发出去了。
//      要求 application/json 后，浏览器必须先预检；我们不发 CORS 头，预检失败请求就发不出来。
//   2. DNS rebinding：evil.com 解析到 127.0.0.1，浏览器认为同源，Host 头仍是 evil.com。校验 Host 即可。
//
// deploy/ota-mcp 和 deploy/dida-mcp 各自是独立的 Docker 构建上下文，import 不到这里，
// 那两个文件里内联了同一份判断；改这里时记得一起改。

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', '::', '']);

function hostnameOf(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase();
  // IPv6 字面量是 [::1]:4179
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    return end > 0 ? text.slice(1, end) : '';
  }
  return text.split(':')[0];
}

// TRAVEL_ALLOWED_HOSTS 用于反代/自定义域名场景：逗号分隔，只写主机名，不带端口。
export function allowedHosts() {
  const configured = String(process.env.TRAVEL_ALLOWED_HOSTS || '')
    .split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  return configured.length ? new Set(configured) : LOOPBACK_HOSTS;
}

export function isHostAllowed(header) {
  return allowedHosts().has(hostnameOf(header));
}

// 浏览器跨站 POST 一定带 Origin；Node 客户端（stdio 桥、调试脚本、测试）不带。
export function isOriginAllowed(origin, host) {
  if (origin === undefined || origin === null) return true;
  let parsed;
  try { parsed = new URL(String(origin)); } catch { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return parsed.host.toLowerCase() === String(host || '').toLowerCase();
}

export function isJsonContentType(value) {
  return typeof value === 'string' && /^application\/json\s*(;|$)/i.test(value.trim());
}

// 返回 null 表示放行；否则返回 { status, error } 让调用方直接响应。
export function checkRequest(req) {
  const headers = req.headers || {};
  if (!isHostAllowed(headers.host)) return { status: 403, error: 'host_not_allowed' };
  if ((req.method || 'GET') !== 'POST') return null;
  if (!isOriginAllowed(headers.origin, headers.host)) return { status: 403, error: 'origin_not_allowed' };
  if (!isJsonContentType(headers['content-type'])) return { status: 415, error: 'content_type_must_be_application_json' };
  return null;
}
