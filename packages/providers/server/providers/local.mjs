import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

// Direct adapters use dependencies installed with this package. A gateway image
// may instead contain only the HTTP clients and remote service URLs.
function resolve(name) {
  try { return require.resolve(name); } catch { return null; }
}

export const railEntry = resolve('12306-mcp');
const binDir = path.resolve(import.meta.dirname, '../../node_modules/.bin');
export const otaBinDir = process.env.OTA_BIN_DIR || binDir;
export const otaInstalled = Boolean(process.env.OTA_BIN_DIR || (resolve('tuniu-cli/package.json') && resolve('@fly-ai/flyai-cli/package.json')));
