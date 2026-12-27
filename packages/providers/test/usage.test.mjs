import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('usage 记录本进程与本月计数并持久化', async () => {
  const file = path.join(os.tmpdir(), `travel-usage-${process.pid}-${Date.now()}.json`);
  process.env.TRAVEL_USAGE_FILE = file;
  try {
    const usage = await import(`../server/providers/usage.mjs?test=${Date.now()}`);
    usage.recordUsage('amap', { ok: true, ms: 120, count: 3 });
    usage.recordUsage('amap', { ok: false, ms: 80, error: 'quota' });

    const snapshot = usage.usageSnapshot();
    assert.equal(snapshot.amap.calls, 2);
    assert.equal(snapshot.amap.month.calls, 2);
    assert.equal(snapshot.amap.month.offers, 3);
    assert.equal(snapshot.amap.month.failed, 1);
    assert.equal(snapshot.amap.avgMs, 100);
    assert.equal(snapshot.amap.month.lastError, 'quota');

    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.providers.amap.calls, 2);
    assert.equal(saved.period, new Date().toISOString().slice(0, 7));
  } finally {
    fs.rmSync(file, { force: true });
    delete process.env.TRAVEL_USAGE_FILE;
  }
});
