import fs from 'node:fs';
import path from 'node:path';

// 进程内统计 + 按月持久化。只有设置 TRAVEL_USAGE_FILE 才写盘，避免测试污染。
const FILE = process.env.TRAVEL_USAGE_FILE || null;

const currentPeriod = () => new Date().toISOString().slice(0, 7);
const empty = () => ({
  calls: 0, ok: 0, failed: 0, offers: 0, totalMs: 0,
  lastAt: null, lastMs: null, lastError: null,
});

const sinceRestart = new Map();
let month = { period: currentPeriod(), providers: {} };

function ensurePeriod() {
  const period = currentPeriod();
  if (month.period !== period) month = { period, providers: {} };
}

function load() {
  if (!FILE) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (parsed?.period === currentPeriod() && parsed.providers && typeof parsed.providers === 'object') {
      month = { period: parsed.period, providers: parsed.providers };
    }
  } catch {
    // 首次运行、文件损坏或只读环境，保持内存统计
  }
}
load();

function save() {
  if (!FILE) return;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(month));
  } catch {
    // 只读容器里写不了就只保留内存统计
  }
}

function bump(target, { ok, ms = 0, count = null, error = null } = {}) {
  const item = target || empty();
  item.calls += 1;
  if (ok) item.ok += 1;
  else item.failed += 1;
  item.totalMs += Math.max(0, Number(ms) || 0);
  if (Number.isFinite(count)) item.offers += count;
  item.lastAt = new Date().toISOString();
  item.lastMs = Math.round(Number(ms) || 0);
  if (!ok) item.lastError = String(error || 'error').slice(0, 120);
  return item;
}

function withAverage(item) {
  return { ...item, avgMs: item.calls ? Math.round(item.totalMs / item.calls) : null };
}

export function recordUsage(provider, options = {}) {
  ensurePeriod();
  sinceRestart.set(provider, bump(sinceRestart.get(provider), options));
  month.providers[provider] = bump(month.providers[provider], options);
  save();
}

export function usageSnapshot() {
  ensurePeriod();
  const providers = new Set([...sinceRestart.keys(), ...Object.keys(month.providers)]);
  return Object.fromEntries([...providers].map(provider => {
    const since = sinceRestart.get(provider) || empty();
    const monthly = month.providers[provider] || empty();
    return [provider, { ...withAverage(since), month: withAverage(monthly) }];
  }));
}

export function usagePeriod() {
  ensurePeriod();
  return month.period;
}

export function resetUsage() {
  sinceRestart.clear();
  month = { period: currentPeriod(), providers: {} };
  save();
}
