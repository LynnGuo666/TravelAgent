import test from 'node:test';
import assert from 'node:assert/strict';

import { parseYaml, quotaError, quotaFor } from '../server/quota.mjs';

test('parseYaml 支持注释、嵌套 map、数字和布尔值', () => {
  const config = parseYaml(`
# 本地调用上限
quotas:
  amap:
    monthly: 3000
    enforce: true
  tuniu:
    monthly: 500
    enforce: false
`);
  assert.deepEqual(config, {
    quotas: {
      amap: { monthly: 3000, enforce: true },
      tuniu: { monthly: 500, enforce: false },
    },
  });
});

test('quotaFor 读取 config.yml 的高德上限', () => {
  const quota = quotaFor('amap');
  assert.equal(quota.monthly, 3000);
  assert.equal(quota.enforce, true);
  assert.equal(quota.source, 'config.yml');
  assert.match(quota.note, /达到上限拒绝/);
});

test('quotaError 达到上限才报错', () => {
  assert.equal(quotaError('amap', 2999), null);
  const error = quotaError('amap', 3000);
  assert.ok(error);
  assert.equal(error.quota, true);
  assert.equal(error.limit, 3000);
  assert.match(error.message, /本月高德调用已达上限 3000 次/);
});

test('没有配置或未开启 enforce 的供应商不拦截', () => {
  assert.equal(quotaError('flyai', 999999), null);
  assert.equal(quotaFor('flyai').monthly, null);
});
