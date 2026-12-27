#!/usr/bin/env node
/**
 * 按本机路径生成 MCP 客户端配置（含绝对路径的配置不入库）。
 *
 *   node scripts/gen-config.mjs            # 打印到终端
 *   node scripts/gen-config.mjs --write    # 写入 mcp-config.json / opencode.json / opencode.json.example
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BRIDGE = path.join(ROOT, 'scripts/stdio-bridge.mjs');
const MAPKIT = path.join(ROOT, 'deploy/mapkit-mcp/.build/mapkit-mcp');

const claude = {
  mcpServers: {
    travel: { command: 'node', args: [BRIDGE], env: { TRAVEL_MCP_VERBOSE: '0' } },
    ...(fs.existsSync(MAPKIT) ? { mapkit: { command: MAPKIT, args: [], env: {} } } : {}),
  },
};

const opencode = {
  $schema: 'https://opencode.ai/config.json',
  mcp: {
    travel: { type: 'local', command: ['node', BRIDGE], enabled: true, timeout: 180000 },
    ...(fs.existsSync(MAPKIT) ? { mapkit: { type: 'local', command: [MAPKIT], enabled: true, timeout: 120000 } } : {}),
  },
};

const targets = [
  { file: 'mcp-config.json', value: claude },
  // 真正生效的工作区配置：在本目录打开 OpenCode 就会加载它。
  { file: 'opencode.json', value: opencode },
  // 同样的内容留一份 .example，方便拷到别的仓库或全局配置。
  { file: 'opencode.json.example', value: opencode },
];
const write = process.argv.includes('--write');

for (const { file, value } of targets) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (write) {
    fs.writeFileSync(path.join(ROOT, file), text);
    console.log(`写入 ${file}`);
  } else {
    console.log(`# ${file}\n${text}`);
  }
}

if (!fs.existsSync(MAPKIT)) {
  console.error(`提示：MapKit 二进制还不存在，先跑 npm run build:mapkit（${MAPKIT}）`);
}
