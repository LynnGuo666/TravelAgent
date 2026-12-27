import path from 'node:path'
import { credentialVault } from './credentials.js'
export { credentialVault }

export const root = path.resolve(import.meta.dirname, '../../..')
export const localHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

function int(value: string | undefined, fallback: number, max: number) {
  if (!value) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error('端口或任务并发设置无效。')
  return n
}

export function settings(env: NodeJS.ProcessEnv = process.env) {
  const host = env.TRAVEL_HOST || '127.0.0.1'
  const port = int(env.TRAVEL_PORT, 4180, 65535)
  const apiKey = env.TRAVEL_API_KEY?.trim()
  const base = new URL(env.TRAVEL_PUBLIC_URL || 'http://127.0.0.1:' + port)
  if (
    base.pathname !== '/' ||
    base.search ||
    base.hash ||
    base.username ||
    base.password ||
    !(base.protocol === 'https:' || (base.protocol === 'http:' && localHosts.has(base.hostname)))
  ) {
    throw new Error('TRAVEL_PUBLIC_URL 必须为不带路径的 HTTPS 地址或本机 HTTP 地址。')
  }
  if ((!localHosts.has(host) || !localHosts.has(base.hostname)) && (!apiKey || !env.TRAVEL_PUBLIC_URL)) {
    throw new Error('对外提供服务必须设置 TRAVEL_API_KEY 和 TRAVEL_PUBLIC_URL。')
  }
  if (apiKey && Buffer.byteLength(apiKey) < 24) throw new Error('TRAVEL_API_KEY 至少需要 24 字节。')
  const localSessions = env.TRAVEL_LOCAL_SESSIONS === 'true'
  if (localSessions && (!localHosts.has(host) || !localHosts.has(base.hostname))) {
    throw new Error('独立的本机浏览器会话只能在回环地址使用。')
  }
  const adminKey = env.TRAVEL_ADMIN_PASSWORD?.trim() || undefined
  if (
    adminKey &&
    (Buffer.byteLength(adminKey) < 16 || [apiKey, env.TRAVEL_WEB_PASSWORD?.trim()].includes(adminKey))
  ) {
    throw new Error('TRAVEL_ADMIN_PASSWORD 须独立设置且至少 16 字节。')
  }
  const credentialKey = env.TRAVEL_CREDENTIAL_KEY?.trim()
  if (credentialKey && [apiKey, adminKey, env.TRAVEL_WEB_PASSWORD?.trim()].includes(credentialKey)) {
    throw new Error('TRAVEL_CREDENTIAL_KEY 不能复用登录口令或服务密钥。')
  }
  const vault = credentialVault(credentialKey)
  const data = env.TRAVEL_DATABASE_URL || path.join(root, '.data/travel.sqlite')
  return {
    host,
    port,
    base: base.origin,
    apiKey,
    adminKey,
    vault,
    webKey: env.TRAVEL_WEB_PASSWORD || (localSessions ? undefined : apiKey),
    database: /^postgres(ql)?:\/\//.test(data) || data === ':memory:' ? data : path.resolve(root, data),
    concurrency: int(env.TRAVEL_CONCURRENCY, 2, 12),
    embedded: env.TRAVEL_EMBED_WORKER !== 'false',
    webRoot: path.join(root, 'apps/web/dist'),
  }
}
export type Settings = ReturnType<typeof settings>

// A deployment may already inject the model key under another environment
// variable. Resolve it locally and never put its value into browser config.
export function loadModelKey(env: NodeJS.ProcessEnv = process.env) {
  const alias = env.TRAVEL_AI_KEY_ENV
  if (alias && !env.TRAVEL_AI_API_KEY && /^[A-Z][A-Z0-9_]*$/.test(alias) && env[alias]) {
    env.TRAVEL_AI_API_KEY = env[alias]
  }
}
