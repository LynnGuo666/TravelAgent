import test from 'node:test';
import assert from 'node:assert/strict';

import { addDays, city, credentialsFromHeaders, date, days } from '../server/mcp-data/validation.mjs';

test('city 去空白并拒绝空值/超长/非字符串', () => {
  assert.equal(city('  深圳 '), '深圳');
  assert.equal(city(' 深圳 ', '出发城市'), '深圳');
  assert.throws(() => city(''), /城市无效/);
  assert.throws(() => city('', '出发城市'), /出发城市无效/);
  assert.throws(() => city('   '), /城市无效/);
  assert.throws(() => city(42), /城市无效/);
  assert.throws(() => city('深'.repeat(101)), /城市无效/);
});

test('date 只接受真实存在的 YYYY-MM-DD', () => {
  assert.equal(date('2026-10-26'), '2026-10-26');
  assert.throws(() => date('2026-13-01'), /日期无效/);
  assert.throws(() => date('2026-02-30'), /日期无效/);
  assert.throws(() => date('2026/10/26'), /日期无效/);
  assert.throws(() => date('2026-10-26T00:00'), /日期无效/);
});

test('days 限制在 1..21 的整数', () => {
  assert.equal(days(1), 1);
  assert.equal(days(21), 21);
  assert.throws(() => days(0), /天数无效/);
  assert.throws(() => days(22), /天数无效/);
  assert.throws(() => days(1.5), /天数无效/);
  assert.throws(() => days('3'), /天数无效/);
});

test('addDays 跨月且不受本地时区影响', () => {
  assert.equal(addDays('2026-10-26', 0), '2026-10-26');
  assert.equal(addDays('2026-10-26', 5), '2026-10-31');
  assert.equal(addDays('2026-10-30', 3), '2026-11-02');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('credentialsFromHeaders 只取已知请求头并去空白', () => {
  assert.deepEqual(
    credentialsFromHeaders({ 'x-tuniu-key': ' abc ', 'x-flyai-key': 'f1', 'x-unknown': 'ignored' }),
    { tuniu: 'abc', flyai: 'f1' },
  );
  assert.deepEqual(credentialsFromHeaders({}), {});
});

test('credentialsFromHeaders 拒绝控制字符、空值和超长凭据', () => {
  assert.throws(() => credentialsFromHeaders({ 'x-dida-key': '' }), /凭据格式无效/);
  assert.throws(() => credentialsFromHeaders({ 'x-dida-key': 'a\u0001b' }), /凭据格式无效/);
  assert.throws(() => credentialsFromHeaders({ 'x-dida-key': 'k'.repeat(513) }), /凭据格式无效/);
  // 同名请求头重复到达时 Node 可能给出数组，这里必须拒绝而不是拼字符串
  assert.throws(() => credentialsFromHeaders({ 'x-dida-key': ['a', 'b'] }), /凭据格式无效/);
});
