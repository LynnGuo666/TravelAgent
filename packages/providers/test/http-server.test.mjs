import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

import { createServer as createOtaServer, readBody as readOtaBody } from '../deploy/ota-mcp/server.mjs';
import { createServer as createDidaServer, readBody as readDidaBody } from '../deploy/dida-mcp/server.mjs';

async function withServer(createServer, run) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function post(base, body) {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }).then(async response => ({ status: response.status, body: await response.json() }));
}

// 逐字节喂进去，模拟最坏的 TCP 分块：多字节 UTF-8 一定会在中间被切开
async function* byteChunks(text) {
  for (const byte of Buffer.from(text, 'utf8')) yield Buffer.from([byte]);
}

test('readBody 逐字节累积也不会切坏中文', async () => {
  const text = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', note: '深圳市南山区科技园' });
  assert.equal(await readOtaBody(byteChunks(text)), text);
  assert.equal(await readDidaBody(byteChunks(text)), text);
});

test('readBody 超过上限时报错', async () => {
  const text = '中文请求体';
  assert.equal(await readOtaBody(byteChunks(text), 1024), text);
  await assert.rejects(() => readOtaBody(byteChunks(text), 4), /请求过大/);
  await assert.rejects(() => readDidaBody(byteChunks(text), 4), /请求过大/);
});

test('ota-mcp：tools/list 回显请求 id，返回 6 个工具', async () => {
  await withServer(createOtaServer, async base => {
    const { status, body } = await post(base, { jsonrpc: '2.0', id: 'req-1', method: 'tools/list' });
    assert.equal(status, 200);
    assert.equal(body.id, 'req-1');
    assert.equal(body.result.tools.length, 6);
  });
});

test('ota-mcp：工具报错时仍回显请求 id', async () => {
  await withServer(createOtaServer, async base => {
    const { body } = await post(base, { jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: '不存在的工具', arguments: {} } });
    assert.equal(body.id, 42);
    assert.match(body.error.message, /不支持的工具/);
  });
});

test('ota-mcp：请求体不是 JSON 时 id 为 null 而不是丢字段', async () => {
  await withServer(createOtaServer, async base => {
    const { body } = await post(base, 'not json');
    assert.equal(body.id, null);
    assert.equal(body.jsonrpc, '2.0');
    assert.ok(body.error);
  });
});

test('ota-mcp：中文请求体跨块传入也能完整解析', async () => {
  await withServer(createOtaServer, async base => {
    // 用未知方法触发 method_not_found：不碰任何上游，只验证请求体没被切坏
    const payload = { jsonrpc: '2.0', id: 'chinese', method: 'unknown_method', note: '深圳市南山区科技园' };
    const buffer = Buffer.from(JSON.stringify(payload), 'utf8');
    const cut = buffer.indexOf(Buffer.from('深')) + 1; // 切在「深」字的 3 个字节中间
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(buffer.subarray(0, cut));
          controller.enqueue(buffer.subarray(cut));
          controller.close();
        },
      }),
      duplex: 'half',
    });
    const body = await response.json();
    assert.equal(body.id, 'chinese'); // 解析成功才会回显 id
    assert.equal(body.error.code, -32601);
  });
});

test('dida-mcp：参数报错时回显请求 id', async () => {
  await withServer(createDidaServer, async base => {
    const { body } = await post(base, { jsonrpc: '2.0', id: 'dida-1', method: 'tools/call', params: { name: 'dida_search_hotels', arguments: {} } });
    assert.equal(body.id, 'dida-1');
    assert.match(body.error.message, /无效工具参数/);
  });
});

test('两个服务：/health 带版本与进程信息，未知路径返回 404', async () => {
  await withServer(createOtaServer, async base => {
    const health = await fetch(`${base}/health`).then(response => response.json());
    assert.equal(health.ok, true);
    assert.equal(health.tools, 6);
    assert.match(health.version, /^\d+\.\d+\.\d+/);
    assert.ok(Number.isInteger(health.pid) && health.pid > 0);
    assert.match(health.startedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(health.uptimeSeconds >= 0);
    assert.equal((await fetch(`${base}/mcp`)).status, 404);
  });
  await withServer(createDidaServer, async base => {
    const health = await fetch(`${base}/health`).then(response => response.json());
    assert.equal(health.ok, true);
    assert.equal(health.tools, 1);
    assert.match(health.version, /^\d+\.\d+\.\d+/);
  });
});
