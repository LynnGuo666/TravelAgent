#!/usr/bin/env node
/**
 * 自检：对 4 个服务执行 tools/list；加 --call 再打一次真实查询。
 *
 *   node scripts/smoke.mjs          # 只列工具
 *   node scripts/smoke.mjs --call   # 额外验证真实数据（道旅 + 12306 站点）
 */
import { origins, requestSample, sampleCount } from './gateway-sample.mjs';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || line.trim().startsWith('#')) continue;
    const [, key, raw] = match;
    let value = raw;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnv();

const expected = {
  ota: ['flyai_search_flight', 'flyai_search_train', 'flyai_search_poi', 'tuniu_search_flight', 'tuniu_search_train', 'tuniu_search_ticket'],
  rail: ['get-current-date', 'get-stations-code-in-city', 'get-station-code-of-citys', 'get-station-code-by-names',
    'get-station-by-telecode', 'get-tickets', 'get-interline-tickets', 'get-train-route-stations'],
  dida: ['dida_search_hotels'],
  data: ['travel_trip_discover', 'travel_trip_search', 'travel_search_transport', 'travel_search_stays',
    'travel_search_attractions', 'travel_search_places', 'travel_map_geocode', 'travel_map_reverse_geocode',
    'travel_map_search_places', 'travel_map_directions'],
};

// 12306-mcp 是第三方二进制，没有 /health，直接读它的依赖版本。
const railVersion = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'deploy/rail-mcp/package.json'), 'utf8'));
    return `12306-mcp@${pkg.dependencies['12306-mcp']}`;
  } catch { return '12306-mcp'; }
})();

async function serviceVersion(service) {
  if (service === 'rail') return railVersion;
  try {
    const response = await fetch(`${origins[service]}/health`, { redirect: 'error', signal: AbortSignal.timeout(2000) });
    if (!response.ok) return '-';
    const health = await response.json();
    if (!/^\d+\.\d+\.\d+(-dev)?$/.test(health?.version)) return '-';
    return `v${health.version}${/^[a-f0-9]{7,40}(-dirty)?$/.test(health.revision) ? ` (${health.revision})` : ''}`;
  } catch { return '-'; }
}

let failures = 0;
for (const [service, required] of Object.entries(expected)) {
  try {
    const { tools } = await requestSample(service, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    if (!Array.isArray(tools)) throw new Error('缺少 MCP 工具列表');
    const missing = required.filter(name => !tools.some(tool => tool?.name === name));
    const valid = !missing.length && tools.length === required.length;
    if (!valid) failures += 1;
    const version = await serviceVersion(service);
    const detail = valid ? required.join(', ') : missing.length ? '缺少 ' + missing.join(', ') : '存在额外工具';
    console.log(`${valid ? '✅' : '⚠️'} ${service.padEnd(5)} ${version.padEnd(22)} ${tools.length}/${required.length} 工具  ${detail}`);
  } catch (error) {
    failures += 1;
    console.log(`❌ ${service.padEnd(5)} ${error.message}`);
  }
}

if (process.argv.includes('--call')) {
  console.log('\n--- 真实查询 ---');
  const stay = { city: '深圳', area: '南山', checkInDate: nextWeek(), stayNights: 1, size: 3 };
  const tests = [
    {
      label: '12306 站点字典（上海/杭州）',
      service: 'rail',
      body: {
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'get-station-code-of-citys', arguments: { citys: '上海|杭州' } },
      },
    },
    {
      label: '道旅酒店（深圳南山 1 晚）',
      service: 'dida',
      body: {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: {
          name: 'dida_search_hotels',
          arguments: stay,
        },
      },
    },
    {
      label: '聚合层（深圳南山住宿）',
      service: 'data',
      body: {
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: {
          name: 'travel_search_stays',
          arguments: stay,
        },
      },
    },
  ];
  for (const test of tests) {
    try {
      const result = await requestSample(test.service, test.body);
      const count = sampleCount(test.service, result);
      console.log(`✅ ${test.label}（${count} 条）`);
    } catch (error) {
      failures += 1;
      console.log(`❌ ${test.label}：${error.message}`);
    }
  }
}

function nextWeek() {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  return date.toISOString().slice(0, 10);
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项异常`);
process.exit(failures === 0 ? 0 : 1);
