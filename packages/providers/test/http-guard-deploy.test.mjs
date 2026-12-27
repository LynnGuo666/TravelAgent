import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import { createServer as createOtaServer } from '../deploy/ota-mcp/server.mjs';
import { createServer as createDidaServer } from '../deploy/dida-mcp/server.mjs';

async function withServer(createServer, run) {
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

function raw(port, { method = 'GET', path = '/health', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// 内联在 deploy/*/server.mjs 里的防护判断，和 server/http-guard.mjs 是同一套规则
for (const [name, createServer] of [['ota-mcp', createOtaServer], ['dida-mcp', createDidaServer]]) {
  test(`${name}：伪造 Host 头被拒`, async () => {
    await withServer(createServer, async (base, port) => {
      assert.equal((await raw(port, { headers: { Host: 'evil.com' } })).status, 403);
      assert.equal((await raw(port, { headers: { Host: `127.0.0.1:${port}` } })).status, 200);
    });
  });

  test(`${name}：POST 非 JSON Content-Type 与跨站 Origin 被拒`, async () => {
    await withServer(createServer, async base => {
      const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

      const plain = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: payload });
      assert.equal(plain.status, 415);
      assert.equal((await plain.json()).error, 'content_type_must_be_application_json');

      const cross = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.com' },
        body: payload,
      });
      assert.equal(cross.status, 403);

      const ok = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).result.tools.length > 0, true);
    });
  });

  test(`${name}：GET /health 不需要 Content-Type`, async () => {
    await withServer(createServer, async base => {
      const response = await fetch(`${base}/health`);
      assert.equal(response.status, 200);
    });
  });
}
