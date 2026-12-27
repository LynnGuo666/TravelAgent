#!/usr/bin/env node
/**
 * MapKit MCP 自检（stdio）：initialize → tools/list → 一次真实搜索。
 *
 *   node scripts/smoke-mapkit.mjs
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BIN = path.join(ROOT, 'deploy/mapkit-mcp/.build/mapkit-mcp');

if (!fs.existsSync(BIN)) {
  console.error(`未找到二进制：${BIN}\n先执行：npm run build:mapkit`);
  process.exit(1);
}

const child = spawn(BIN, [], { stdio: ['pipe', 'pipe', 'inherit'] });

const requests = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mapkit_search_places', arguments: { query: '上海 外滩', limit: 1 } } },
];

for (const request of requests) child.stdin.write(`${JSON.stringify(request)}\n`);
child.stdin.end();

let buffer = '';
let failures = 0;
child.stdout.on('data', chunk => { buffer += chunk.toString(); });
child.on('close', () => {
  for (const line of buffer.split('\n')) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === 1) {
      console.log(`✅ initialize → ${message.result.serverInfo.name} ${message.result.serverInfo.version}`);
    } else if (message.id === 2) {
      const names = message.result.tools.map(tool => tool.name);
      console.log(`✅ tools/list → ${names.length} 个：${names.join(', ')}`);
      if (names.length !== 4) failures += 1;
    } else if (message.id === 3) {
      if (message.result?.isError) {
        failures += 1;
        console.log(`❌ 搜索失败：${message.result.content[0].text}`);
      } else {
        const data = JSON.parse(message.result.content[0].text);
        const first = data.results[0];
        console.log(`✅ 搜索 → ${first.name} (${first.latitude},${first.longitude})`);
        console.log(`   coordinateSystem=${data.coordinateSystem}`);
      }
    }
  }
  console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项异常`);
  process.exit(failures === 0 ? 0 : 1);
});
