import assert from 'node:assert/strict';
import test from 'node:test';
import { checkVersions } from '../scripts/check-versions.mjs';

const names = ['12306-mcp', '@fly-ai/flyai-cli', 'tuniu-cli'];
const version = '1.9.2';
function fixture() {
  const files = { 'package.json': { dependencies: {} } };
  for (const [folder, specs] of [['rail', names.slice(0, 1)], ['ota', names.slice(1)]]) {
    const dir = 'deploy/' + folder + '-mcp/';
    const packages = { '': { dependencies: {} } };
    files[dir + 'package.json'] = { dependencies: {} };
    files[dir + 'package-lock.json'] = { packages };
    for (const name of specs) {
      files['package.json'].dependencies[name] = version;
      files[dir + 'package.json'].dependencies[name] = version;
      files['node_modules/' + name + '/package.json'] = { name, version };
      packages[''].dependencies[name] = version;
      packages['node_modules/' + name] = { version };
    }
  }
  return files;
}

test('默认只读本机声明、安装与两份部署锁，禁止隐式联网', async () => {
  let calls = 0;
  const files = fixture();
  const report = await checkVersions({ read: path => files[path], fetchImpl: () => calls++ });
  assert.equal(calls, 0);
  assert.equal(report.code, 0);
  assert.equal(report.lines.length, 3);
  assert.ok(report.lines.every(line => line.includes('本地一致，未联网')));
});

test('本机缺包、部署锁顶层声明漂移或解析版本不一致均报错且不回显非版本字段', async () => {
  const files = fixture();
  const lock = files['deploy/ota-mcp/package-lock.json'].packages;
  lock[''].dependencies[names[1]] = 'https://secret.example';
  lock['node_modules/tuniu-cli'].version = '0.0.1';
  const report = await checkVersions({ read: path => {
    if (!files[path] || path === 'node_modules/12306-mcp/package.json') throw new Error('secret');
    return files[path];
  } });
  assert.equal(report.code, 1);
  assert.match(report.lines[0], /已装 缺失/);
  assert.match(report.lines[1], /锁声明 缺失/);
  assert.match(report.lines[2], /锁版本 0\.0\.1/);
  assert.doesNotMatch(report.lines.join(''), /secret/);
});

test('联网只访问固定的 npm 官方地址，禁重定向、禁鉴权，按数字比较更新', async () => {
  const calls = [];
  const files = fixture();
  const report = await checkVersions({ live: true, read: path => files[path], fetchImpl: async (url, options) => {
    calls.push([url, options]);
    const name = decodeURIComponent(url.split('/').at(-2));
    return Response.json({ name, version: name === names[0] ? '1.10.0' : version });
  } });
  assert.deepEqual(calls.map(([url]) => url), names.map(name =>
    'https://registry.npmjs.org/' + name.replace('/', '%2F') + '/latest'));
  for (const [, { signal, ...options }] of calls) {
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(options, { credentials: 'omit', redirect: 'error' });
  }
  assert.equal(report.code, 2);
  assert.match(report.lines[0], /发现更新/);
  assert.match(report.lines[1], /与 npm 一致/);
});

test('超时、未找到包和响应包名不符不会误报为最新或输出远端内容', async () => {
  const files = fixture();
  const report = await checkVersions({ live: true, read: path => files[path], fetchImpl: async url => {
    if (url.includes('12306')) throw new DOMException('secret', 'TimeoutError');
    if (url.includes('tuniu')) return new Response('secret', { status: 404 });
    return Response.json({ name: 'secret', version });
  } });
  assert.equal(report.code, 1);
  assert.match(report.lines[0], /查询超时/);
  assert.match(report.lines[1], /包名或版本格式异常/);
  assert.match(report.lines[2], /未找到包/);
  assert.doesNotMatch(report.lines.join(''), /secret|与 npm 一致/);
});

test('部分组件有更新时，另一组件的本地异常优先决定退出码', async () => {
  const files = fixture();
  delete files['deploy/rail-mcp/package-lock.json'];
  const report = await checkVersions({ live: true, read: path => files[path],
    fetchImpl: async url => Response.json({ name: decodeURIComponent(url.split('/').at(-2)), version: '2.0.0' }) });
  assert.equal(report.code, 1);
  assert.match(report.lines[0], /本地版本不一致或不完整/);
  assert.match(report.lines[1], /发现更新/);
});
