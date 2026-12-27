#!/usr/bin/env node
/**
 * 零依赖语法检查：对仓库内所有 .mjs 跑 node --check。
 * 只查语法，不查风格，够用作提交前的最低门槛。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SKIP = new Set(['node_modules', '.git', '.run', '.build']);

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.mjs')) files.push(full);
  }
})(ROOT);

let failed = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed += 1;
    process.stderr.write(`${path.relative(ROOT, file)}\n${result.stderr}`);
  }
}

console.log(`${files.length} 个 .mjs 文件语法检查${failed ? `：${failed} 个失败` : '通过'}`);
process.exit(failed ? 1 : 0);
