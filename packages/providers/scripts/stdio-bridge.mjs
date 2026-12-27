#!/usr/bin/env node
// Local, read-only data tools. The trip planning API lives in apps/mcp.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const envPath = path.resolve(import.meta.dirname, '../.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
const { createProviders } = await import('../index.mjs');
const { VERSION } = await import('../server/version.mjs');
const providers = createProviders();
const tools = providers.map(({ execute, ...tool }) => tool);
const pending = new Map();

function send(id, fields) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...fields }) + '\n');
}

async function handle(line) {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); }
  catch { return send(null, { error: { code: -32700, message: 'parse error' } }); }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return send(message?.id ?? null, { error: { code: -32600, message: 'invalid request' } });
  }
  const { id, method, params } = message;
  if (id == null) {
    if (method === 'notifications/cancelled') pending.get(params?.requestId)?.abort();
    return;
  }
  if (method === 'initialize') return send(id, { result: {
    protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'travel-data-mcp', version: VERSION },
  } });
  if (method === 'ping') return send(id, { result: {} });
  if (method === 'tools/list') return send(id, { result: { tools } });
  if (method !== 'tools/call') return send(id, { error: { code: -32601, message: 'method not found' } });

  const tool = providers.find(candidate => candidate.name === params?.name);
  if (!tool || pending.has(id)) return send(id, { error: { code: -32602, message: 'invalid request' } });
  const controller = new AbortController();
  pending.set(id, controller);
  try {
    const result = await tool.execute(params.arguments ?? {}, controller.signal);
    send(id, { result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false } });
  } catch (error) {
    send(id, { result: { isError: true, content: [{ type: 'text', text: String(error.message).slice(0, 300) }] } });
  } finally {
    pending.delete(id);
  }
}

createInterface({ input: process.stdin }).on('line', handle);
