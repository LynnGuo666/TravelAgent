import { createStdioClient } from '../stdio-client.mjs';
import fs from 'node:fs';
import path from 'node:path';

import { recordUsage } from './usage.mjs';

const BIN = process.env.MAPKIT_MCP_BIN
  || path.resolve(import.meta.dirname, '../../deploy/mapkit-mcp/.build/mapkit-mcp');

const request = createStdioClient('Apple MapKit', BIN);

export function mapkitAvailable() {
  try {
    fs.accessSync(BIN, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function callMapkitTool(name, args) {
  const startedAt = Date.now();
  try {
    const result = await request('tools/call', { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.[0]?.text || 'MapKit 工具错误');
    const text = result?.content?.find(item => item?.type === 'text')?.text;
    const value = text ? JSON.parse(text) : null;
    recordUsage('mapkit', { ok: true, ms: Date.now() - startedAt });
    return value;
  } catch (error) {
    recordUsage('mapkit', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}
