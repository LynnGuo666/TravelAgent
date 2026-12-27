import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// 版本号唯一来源是根 package.json；容器里没带文件时用 env 或 dev 兜底。
function readVersion() {
  if (process.env.TRAVEL_MCP_VERSION) return process.env.TRAVEL_MCP_VERSION;
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0-dev'; }
  catch { return '0.0.0-dev'; }
}

// start-all.sh 会注入 revision；直接跑桥/服务时退回 git，容器里没有 git 就是 null。
function readRevision() {
  if (process.env.TRAVEL_MCP_REVISION) return process.env.TRAVEL_MCP_REVISION;
  const root = path.resolve(import.meta.dirname, '..');
  try {
    const revision = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    if (!revision) return null;
    const dirty = execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    return dirty ? `${revision}-dirty` : revision;
  } catch { return null; }
}

export const VERSION = readVersion();
export const REVISION = readRevision();
export const STARTED_AT = new Date().toISOString();

// /health 用：版本 + 提交 + 进程号 + 启动时间，重启后能一眼看出跑的是哪份代码。
export function healthInfo() {
  return { version: VERSION, ...(REVISION ? { revision: REVISION } : {}),
    pid: process.pid, startedAt: STARTED_AT, uptimeSeconds: Math.round(process.uptime()) };
}
