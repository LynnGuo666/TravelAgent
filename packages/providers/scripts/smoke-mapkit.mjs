#!/usr/bin/env node
/**
 * MapKit MCP 自检（stdio）：initialize → tools/list → 一次真实搜索。
 *
 *   node scripts/smoke-mapkit.mjs
 */
import { spawnSync } from 'node:child_process';
import { checkMapkitSample } from './mapkit-sample.mjs';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BIN = path.join(ROOT, 'deploy/mapkit-mcp/.build/mapkit-mcp');

if (!fs.existsSync(BIN)) {
  console.error(`未找到二进制：${BIN}\n先执行：npm run build:mapkit`);
  process.exit(1);
}

const requests = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mapkit_search_places', arguments: { query: '上海 外滩', limit: 1 } } },
];

const child = spawnSync(BIN, [], {
  input: requests.map(request => JSON.stringify(request)).join('\n') + '\n',
  encoding: 'utf8', timeout: 30000,
  env: { HOME: process.env.HOME, PATH: process.env.PATH, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR },
});
try {
  const sample = checkMapkitSample(child);
  console.log('MapKit 初始化及 4 个工具验证通过，上海外滩样例返回有效坐标。', sample.coordinateSystem);
} catch (error) {
  console.error('MapKit 自检未通过。', error.message);
  process.exitCode = 1;
}
