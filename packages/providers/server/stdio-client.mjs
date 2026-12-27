import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { controllerFor } from './providers/http-client.mjs';

// Share a private child for concurrent read-only requests. Sending no parent
// secrets keeps both subprocesses independent of the Agent's credentials.
const envNames = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ', 'SystemRoot', 'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'];

export function createStdioClient(label, bin, args = []) {
  let worker;
  function open() {
    if (!bin) throw new Error(`${label} 未安装`);
    const env = Object.fromEntries(envNames.flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
    const child = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'ignore'] });
    const pending = new Map();
    let lastId = 0;
    let idle;
    const current = { request };
    worker = current;

    function close() {
      if (worker === current) worker = null;
      clearTimeout(idle);
      for (const task of pending.values()) task.reject(new Error(`${label} 连接中断`));
      pending.clear();
      if (!child.killed) child.kill();
    }
    child.on('exit', close);
    child.on('error', close);
    child.stdin.on('error', close);
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const task = pending.get(msg?.id);
      if (!task) return;
      if (msg.error) task.reject(new Error(`${label} MCP 错误 ${msg.error.code}`));
      else task.resolve(msg.result);
    });

    function send(message) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }

    async function request(method, params, signal) {
      signal.throwIfAborted();
      if (worker !== current) throw new Error(`${label} 不可用`);
      clearTimeout(idle);
      const id = ++lastId;
      const abort = () => {
        pending.get(id)?.reject(signal.reason);
        if (child.stdin.writable) send({ method: 'notifications/cancelled', params: { requestId: id } });
      };
      try {
        return await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          signal.addEventListener('abort', abort, { once: true });
          send({ id, method, params });
        });
      } finally {
        signal.removeEventListener('abort', abort);
        pending.delete(id);
        if (worker === current && !pending.size) idle = setTimeout(close, 5000);
      }
    }

    current.ready = request('initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'travel-agent', version: '1.0.0' },
    }, AbortSignal.timeout(20000)).then(() => send({ method: 'notifications/initialized' }))
      .catch(error => { close(); throw error; });
    return current;
  }

  return async function call(method, params, timeout = 20000) {
    const signal = controllerFor(timeout);
    const instance = worker || open();
    await instance.ready;
    return instance.request(method, params, signal);
  };
}
