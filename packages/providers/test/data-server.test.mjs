import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';

import { createServer, tools } from '../deploy/travel-data-mcp/server.mjs';

async function withServer(run) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('data 服务：/health 与 /api/health 带版本和工具数', async () => {
  await withServer(async base => {
    const health = await fetch(`${base}/health`).then(response => response.json());
    assert.equal(health.ok, true);
    assert.equal(health.tools, tools.length);
    assert.match(health.version, /^\d+\.\d+\.\d+/);
    const apiHealth = await fetch(`${base}/api/health`).then(response => response.json());
    assert.equal(apiHealth.health.version, health.version);
    assert.equal(apiHealth.health.tools, tools.length);
  });
});

test('data 服务：/mcp tools/list 返回聚合层工具', async () => {
  await withServer(async base => {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const body = await response.json();
    assert.equal(body.result.tools.length, tools.length);
  });
});

test('data 服务：/api/call 参数校验返回 400', async () => {
  await withServer(async base => {
    const call = body => fetch(`${base}/api/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(async response => ({ status: response.status, body: await response.json() }));

    assert.equal((await call({ tool: 'travel_search_places', args: null })).status, 400);
    assert.equal((await call({ tool: 'not_a_tool', args: {} })).status, 400);
    assert.equal((await call({ args: {} })).status, 400);
  });
});

const dist = path.resolve(import.meta.dirname, '../console/dist/index.html');
test('data 服务：构建后 / 返回调试台页面', { skip: !fs.existsSync(dist) }, async () => {
  await withServer(async base => {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/html/);
    assert.match(await response.text(), /travel-mcp console/);
  });
});

test('data 服务：/api/keys 只返回掩码，不泄露完整 Key', async () => {
  const previous = process.env.DIDA_API_KEY;
  process.env.DIDA_API_KEY = 'test-dida-key-1234567890';
  try {
    await withServer(async base => {
      const body = await fetch(`${base}/api/keys`).then(response => response.json());
      const dida = body.providers.find(item => item.provider === 'dida');
      assert.equal(dida.configured, true);
      assert.equal(dida.masked, 'test…7890');
      assert.equal(dida.quota.supported, false);
      assert.ok(!JSON.stringify(body).includes('test-dida-key-1234567890'));
    });
  } finally {
    if (previous === undefined) delete process.env.DIDA_API_KEY;
    else process.env.DIDA_API_KEY = previous;
  }
});

test('data 服务：/api/keys 包含高德与 MapKit', async () => {
  await withServer(async base => {
    const body = await fetch(`${base}/api/keys`).then(response => response.json());
    const amap = body.providers.find(item => item.provider === 'amap');
    const mapkit = body.providers.find(item => item.provider === 'mapkit');
    assert.ok(amap);
    assert.equal(amap.quota.supported, false);
    assert.match(amap.quota.reason, /高德控制台/);
    assert.ok(mapkit);
    assert.equal(mapkit.mode, 'keyless');
  });
});

test('data 服务：/api/keys 返回 config.yml 的月上限', async () => {
  await withServer(async base => {
    const body = await fetch(`${base}/api/keys`).then(response => response.json());
    const amap = body.providers.find(item => item.provider === 'amap');
    const mapkit = body.providers.find(item => item.provider === 'mapkit');
    assert.equal(amap.limit.monthly, 3000);
    assert.equal(amap.limit.enforce, true);
    assert.equal(amap.limit.source, 'config.yml');
    assert.equal(mapkit.limit.monthly, null);
    assert.match(mapkit.limit.note, /无额度限制/);
  });
});
