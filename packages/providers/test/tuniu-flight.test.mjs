import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callOtaTool } from '../deploy/ota-mcp/server.mjs';
import { searchTuniuTransport } from '../server/providers/ota.mjs';

const route = { departureCityName: '深圳', arrivalCityName: '成都', departureDate: '2027-01-08' };

test('途牛按起飞时段和中转补查，供应商进程收到白名单查询，火车仍只查城市和日期', async t => {
  const binDir = await mkdtemp(join(tmpdir(), 'travel-fares-'));
  t.after(() => rm(binDir, { recursive: true, force: true }));
  await writeFile(join(binDir, 'tuniu'), '#!/usr/bin/env node\nconsole.log(process.argv.at(-1))\n', { mode: 0o700 });
  for (const [kind, filters, extra] of [
    ['flight', undefined, {}],
    ['flight', { startHour: 0, endHour: 11 }, { searchType: 'TIME', departureTime: '00:00-11:59' }],
    ['flight', { startHour: 19 }, { searchType: 'TIME', departureTime: '19:00-23:59' }],
    ['flight', { flightMode: 'transfer', startHour: 9 }, { searchType: 'TRANSFER' }],
    ['train', { startHour: 9, flightMode: 'transfer' }, {}],
  ]) {
    const runner = async (binary, args) => {
      assert.equal(binary, 'tuniu');
      assert.equal(args[1], kind);
      const input = JSON.parse(args.at(-1));
      const clean = await callOtaTool('tuniu_search_' + kind, { ...input, unknown: '--other' }, {}, { binDir });
      assert.deepEqual(clean, { ...route, ...extra });
      return { successCode: true, data: [] };
    };
    assert.deepEqual(await searchTuniuTransport(kind, '深圳', '成都', '2027-01-08', runner, true, filters), []);
  }
});

test('途牛拒绝错误时段和未允许的机票模式', () => {
  for (const input of [{ searchType: 'TIME' }, { searchType: 'TIME', departureTime: '00:00-24:00' },
    { searchType: 'TIME', departureTime: '22:00-12:00' }, { searchType: 'TIME', departureTime: '--help' },
    { searchType: 'TRANSFER', departureTime: '00:00-02:00' }, { searchType: 'other' }]) {
    assert.throws(() => callOtaTool('tuniu_search_flight', { ...route, ...input }, {}), /无效|仅时间/);
  }
});
