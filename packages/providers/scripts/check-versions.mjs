import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const clients = [['12306-mcp', 'rail'], ['@fly-ai/flyai-cli', 'ota'], ['tuniu-cli', 'ota']];
const readJson = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
// These three clients are pinned to stable numeric releases. Never print raw
// dependency specs (possibly credential-bearing URLs) or remote error bodies.
const stable = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,9})(?:\.(?:0|[1-9]\d{0,9})){2}$/.test(value);

function localVersions(name, service, read) {
  const dir = 'deploy/' + service + '-mcp/';
  const get = path => {
    try { return read(path); } catch { return null; }
  };
  const installed = get('node_modules/' + name + '/package.json');
  const lock = get(dir + 'package-lock.json')?.packages;
  return {
    声明: get('package.json')?.dependencies?.[name],
    已装: installed?.name === name ? installed.version : null,
    部署: get(dir + 'package.json')?.dependencies?.[name],
    锁声明: lock?.['']?.dependencies?.[name],
    锁版本: lock?.['node_modules/' + name]?.version,
  };
}

async function registry(name, fetchImpl) {
  try {
    const url = 'https://registry.npmjs.org/' + name.replace('/', '%2F') + '/latest';
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000), credentials: 'omit', redirect: 'error',
    });
    if (!response.ok) return { error: response.status === 404 ? 'npm 未找到包' : 'npm 请求失败' };
    const data = await response.json();
    if (data?.name !== name || !stable(data.version)) return { error: 'npm 包名或版本格式异常' };
    return { version: data.version };
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT';
    return { error: timeout ? 'npm 查询超时' : 'npm 连接失败或响应无效' };
  }
}

export async function checkVersions({ live = false, read = readJson, fetchImpl = fetch } = {}) {
  const lines = await Promise.all(clients.map(async ([name, service]) => {
    const local = localVersions(name, service, read);
    const values = Object.values(local);
    const parts = [name, ...Object.entries(local).map(([key, value]) => key + ' ' + (stable(value) ? value : '缺失或异常'))];
    const consistent = values.every(stable) && new Set(values).size === 1;
    if (!consistent) parts.push('本地版本不一致或不完整');
    let code = consistent ? 0 : 1;
    if (live) {
      const { version, error } = await registry(name, fetchImpl);
      if (error) {
        parts.push(error);
        code = 1;
      } else {
        parts.push('npm latest ' + version);
        if (consistent && version !== local.声明) {
          const newer = version.localeCompare(local.声明, 'en', { numeric: true }) > 0;
          parts.push(newer ? '发现更新' : '本地高于 npm latest，请核对');
          code = newer ? 2 : 1;
        }
      }
    }
    if (!code) parts.push(live ? '与 npm 一致' : '本地一致，未联网');
    return { code, text: parts.join(' · ') };
  }));
  const codes = lines.map(line => line.code);
  return { code: codes.includes(1) ? 1 : Math.max(...codes), lines: lines.map(line => line.text) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--live')) {
    console.error('用法 pnpm run check:versions [--live]');
    process.exitCode = 1;
  } else {
    const report = await checkVersions({ live: args.includes('--live') });
    console.log(report.lines.join('\n'));
    process.exitCode = report.code;
  }
}
