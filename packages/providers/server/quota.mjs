import fs from 'node:fs';
import path from 'node:path';

import { usageSnapshot } from './providers/usage.mjs';

const CONFIG_FILE = path.resolve(import.meta.dirname, '../config.yml');
const LABELS = { amap: '高德', flyai: '飞猪', tuniu: '途牛', dida: '道旅', duffel: 'Duffel' };

let cached = { mtime: 0, config: {} };

function parseScalar(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  const number = Number(trimmed);
  if (trimmed !== '' && Number.isFinite(number)) return number;
  return trimmed;
}

// 只支持本项目需要的嵌套 map + 标量，避免为了一个配置引入 YAML 依赖。
export function parseYaml(text) {
  const root = {};
  const stack = [{ indent: -1, value: root }];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/(^|\s)#.*$/, '').trimEnd();
    if (!line.trim()) return;
    if (/\t/.test(raw)) throw new Error(`config.yml 第 ${index + 1} 行不能使用 Tab`);
    const indent = line.match(/^ */)[0].length;
    const match = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(line.trim());
    if (!match) throw new Error(`config.yml 第 ${index + 1} 行无法解析`);
    const [, key, rawValue] = match;
    while (stack.length > 1 && indent <= stack.at(-1).indent) stack.pop();
    const parent = stack.at(-1).value;
    if (rawValue === undefined || rawValue === '') {
      const child = {};
      parent[key] = child;
      stack.push({ indent, value: child });
    } else {
      parent[key] = parseScalar(rawValue);
    }
  });
  return root;
}

function loadConfig() {
  try {
    const stat = fs.statSync(CONFIG_FILE);
    if (stat.mtimeMs !== cached.mtime) {
      cached = { mtime: stat.mtimeMs, config: parseYaml(fs.readFileSync(CONFIG_FILE, 'utf8')) };
    }
  } catch {
    return cached.config || {};
  }
  return cached.config;
}

export function quotaFor(provider) {
  const entry = loadConfig()?.quotas?.[provider];
  if (!entry || typeof entry !== 'object') {
    return { monthly: null, enforce: false, source: null, note: '未配置（config.yml）' };
  }
  const monthly = Number(entry.monthly);
  const limit = Number.isFinite(monthly) && monthly > 0 ? Math.floor(monthly) : null;
  const enforce = entry.enforce === true;
  return {
    monthly: limit,
    enforce,
    source: 'config.yml',
    note: limit ? `来自 config.yml · ${enforce ? '达到上限拒绝' : '仅展示'}` : 'config.yml 未配置 monthly',
  };
}

export function quotaError(provider, used) {
  const quota = quotaFor(provider);
  if (!quota.enforce || !quota.monthly || used < quota.monthly) return null;
  const error = new Error(`本月${LABELS[provider] || provider}调用已达上限 ${quota.monthly} 次（config.yml）`);
  error.quota = true;
  error.limit = quota.monthly;
  return error;
}

export function assertQuota(provider) {
  const used = usageSnapshot()[provider]?.month?.calls ?? 0;
  const error = quotaError(provider, used);
  if (error) throw error;
}
