import { existsSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import { isHostAllowed, isOriginAllowed, isJsonContentType, checkRequest } from '../server/http-guard.mjs';
import { createServer } from '../deploy/travel-data-mcp/server.mjs';

async function withServer(run) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`, port);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

// fetch 不允许改 Host，用原始 http.request 伪造
function raw(port, { method = 'GET', path = '/health', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('isHostAllowed 只放行回环主机名', () => {
  assert.equal(isHostAllowed('127.0.0.1:4179'), true);
  assert.equal(isHostAllowed('localhost:5173'), true);
  assert.equal(isHostAllowed('[::1]:4179'), true);
  assert.equal(isHostAllowed('evil.com'), false);
  assert.equal(isHostAllowed('127.0.0.1.evil.com'), false);
});

test('isHostAllowed 支持 TRAVEL_ALLOWED_HOSTS 覆盖', () => {
  const previous = process.env.TRAVEL_ALLOWED_HOSTS;
  process.env.TRAVEL_ALLOWED_HOSTS = 'travel.internal, 10.0.0.5';
  try {
    assert.equal(isHostAllowed('travel.internal:4179'), true);
    assert.equal(isHostAllowed('10.0.0.5'), true);
    assert.equal(isHostAllowed('127.0.0.1'), false);
  } finally {
    if (previous === undefined) delete process.env.TRAVEL_ALLOWED_HOSTS;
    else process.env.TRAVEL_ALLOWED_HOSTS = previous;
  }
});

test('isOriginAllowed 只接受同源，没有 Origin 的客户端放行', () => {
  assert.equal(isOriginAllowed(undefined, '127.0.0.1:4179'), true);
  assert.equal(isOriginAllowed('http://127.0.0.1:4179', '127.0.0.1:4179'), true);
  assert.equal(isOriginAllowed('https://evil.com', '127.0.0.1:4179'), false);
  assert.equal(isOriginAllowed('null', '127.0.0.1:4179'), false);
  assert.equal(isOriginAllowed('file:///tmp/a.html', '127.0.0.1:4179'), false);
});

test('isJsonContentType 只接受 application/json', () => {
  assert.equal(isJsonContentType('application/json'), true);
  assert.equal(isJsonContentType('application/json; charset=utf-8'), true);
  assert.equal(isJsonContentType('text/plain'), false);
  assert.equal(isJsonContentType('application/x-www-form-urlencoded'), false);
  assert.equal(isJsonContentType(undefined), false);
});

test('checkRequest：GET 不看 Content-Type，POST 必须带 JSON 与同源 Origin', () => {
  const post = headers => ({ method: 'POST', headers: { host: '127.0.0.1:4179', ...headers } });
  assert.equal(checkRequest({ method: 'GET', headers: { host: '127.0.0.1:4179' } }), null);
  assert.equal(checkRequest(post({ 'content-type': 'application/json' })), null);
  assert.equal(checkRequest(post({ 'content-type': 'text/plain' })).status, 415);
  assert.equal(checkRequest(post({})).status, 415);
  assert.equal(checkRequest(post({ 'content-type': 'application/json', origin: 'https://evil.com' })).status, 403);
  assert.equal(checkRequest({ method: 'POST', headers: { host: 'evil.com', 'content-type': 'application/json' } }).status, 403);
});

test('data 服务：伪造 Host 头被拒（DNS rebinding）', async () => {
  await withServer(async (base, port) => {
    assert.equal((await raw(port, { headers: { Host: 'evil.com' } })).status, 403);
    assert.equal((await raw(port, { headers: { Host: '127.0.0.1:4179' } })).status, 200);
  });
});

test('data 服务：跨站 Origin 的 POST 被拒，同源放行', async () => {
  await withServer(async base => {
    // 空景点集合仍经过实际路由和参数校验，不会拉起本地 OTA CLI 或访问供应商。
    const body = JSON.stringify({ tool: 'travel_search_attractions', args: { city: '深圳', places: [] } });
    const evil = await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.com' }, body });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).error, 'origin_not_allowed');

    const same = await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body });
    assert.equal(same.status, 200);
    assert.equal((await same.json()).ok, true);
  });
});

test('data 服务：POST 非 JSON Content-Type 被拒（CSRF simple request）', async () => {
  await withServer(async base => {
    for (const path of ['/api/call', '/mcp']) {
      const response = await fetch(`${base}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      assert.equal(response.status, 415);
    }
    const noType = await fetch(`${base}/api/call`, { method: 'POST', body: '{}' });
    assert.equal(noType.status, 415);
  });
});

test('data 服务：/api/* 未匹配返回 404，SPA 只兜底前端路由', async () => {
  await withServer(async base => {
    for (const path of ['/api/call', '/api/nope', '/api']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 404, `${path} 不应返回 200 HTML`);
      assert.match(response.headers.get('content-type') || '', /application\/json/);
    }
    const spa = await fetch(`${base}/some/frontend/route`);
    if (existsSync(new URL('../console/dist/index.html', import.meta.url))) {
      assert.equal(spa.status, 200);
      assert.match(spa.headers.get('content-type') || '', /text\/html/);
    } else {
      assert.equal(spa.status, 503);
    }
  });
});

test('data 服务：HEAD 走 GET 路由并省略 body', async () => {
  await withServer(async (base, port) => {
    const response = await fetch(`${base}/health`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /application\/json/);
    assert.equal(await response.text(), '');
    assert.equal((await raw(port, { method: 'HEAD', path: '/health' })).body, '');
  });
});
