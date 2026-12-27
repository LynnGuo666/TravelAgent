#!/usr/bin/env node
/**
 * 自检：对 4 个服务执行 tools/list；加 --call 再打一次真实查询。
 *
 *   node scripts/smoke.mjs          # 只列工具
 *   node scripts/smoke.mjs --call   # 额外验证真实数据（道旅 + 12306 站点）
 */
import { parseMcpResponse } from '../server/mcp-response.mjs';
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

const endpoints = [
  { name: 'ota', base: 'http://127.0.0.1:4176', url: 'http://127.0.0.1:4176/mcp', expect: 6 },
  { name: 'rail', base: null, url: 'http://127.0.0.1:4177/mcp', expect: 8 },
  { name: 'dida', base: 'http://127.0.0.1:4178', url: 'http://127.0.0.1:4178/mcp', expect: 1 },
  { name: 'data', base: 'http://127.0.0.1:4179', url: 'http://127.0.0.1:4179/mcp', expect: 10 },
];

// 12306-mcp 是第三方二进制，没有 /health，直接读它的依赖版本。
const railVersion = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'deploy/rail-mcp/package.json'), 'utf8'));
    return `12306-mcp@${pkg.dependencies['12306-mcp']}`;
  } catch { return '12306-mcp'; }
})();

async function serviceVersion(endpoint) {
  if (!endpoint.base) return railVersion;
  try {
    const response = await fetch(`${endpoint.base}/health`, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return '-';
    const health = await response.json();
    return `v${health.version}${health.revision ? ` (${health.revision})` : ''}`;
  } catch { return '-'; }
}

const credHeaders = (url, body) => {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (url.includes(':4179/') && process.env.TRAVEL_MCP_TOKEN) headers.Authorization = 'Bearer ' + process.env.TRAVEL_MCP_TOKEN;
  if (body.params?.name === 'dida_search_hotels' && process.env.DIDA_API_KEY) headers['X-Dida-Key'] = process.env.DIDA_API_KEY;
  return headers;
};

async function rpc(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: credHeaders(url, body),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  if (!text.trim()) return null;
  return parseMcpResponse(text, body.id);
}

let failures = 0;

for (const endpoint of endpoints) {
  try {
    const data = await rpc(endpoint.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = data?.result?.tools ?? [];
    const mark = tools.length === endpoint.expect ? '✅' : '⚠️';
    if (tools.length !== endpoint.expect) failures += 1;
    const version = await serviceVersion(endpoint);
    console.log(`${mark} ${endpoint.name.padEnd(5)} ${version.padEnd(22)} ${tools.length}/${endpoint.expect} 工具  ${tools.map(t => t.name).join(', ')}`);
  } catch (error) {
    failures += 1;
    console.log(`❌ ${endpoint.name.padEnd(5)} 连接失败：${error.message}`);
  }
}

if (process.argv.includes('--call')) {
  console.log('\n--- 真实查询 ---');
  const tests = [
    {
      label: '12306 站点字典（上海/杭州）',
      url: 'http://127.0.0.1:4177/mcp',
      body: {
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'get-station-code-of-citys', arguments: { citys: '上海|杭州' } },
      },
    },
    {
      label: '道旅酒店（深圳南山 1 晚）',
      url: 'http://127.0.0.1:4178/mcp',
      body: {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: {
          name: 'dida_search_hotels',
          arguments: { city: '深圳', area: '南山', checkInDate: nextWeek(), stayNights: 1, size: 3 },
        },
      },
    },
    {
      label: '聚合层（深圳南山住宿）',
      url: 'http://127.0.0.1:4179/mcp',
      body: {
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: {
          name: 'travel_search_stays',
          arguments: { city: '深圳', area: '南山', checkInDate: nextWeek(), stayNights: 1 },
        },
      },
    },
  ];
  for (const test of tests) {
    try {
      const data = await rpc(test.url, test.body);
      if (data?.error) throw new Error(data.error.message);
      if (data?.result?.isError) throw new Error(data.result.content?.[0]?.text || '工具返回错误');
      const text = data?.result?.content?.[0]?.text ?? '';
      const value = JSON.parse(text);
      if (value.ok === false || value.configured === false) throw new Error('数据源未就绪');
      const count = value.count ?? value.hotelInformationList?.length ?? Object.keys(value).length;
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
