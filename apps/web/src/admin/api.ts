import type { AdminOverview } from '@travel/domain'

export type Diagnosis = { lines: string[]; ok: boolean }

export class AdminError extends Error {
  constructor(public status: number) {
    // Server or proxy errors may refer to a submitted credential. Never echo the response.
    super('管理请求未完成')
  }
}

async function request<T>(path: string, method: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch('/v1/admin' + path, {
    method,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(path === '/diagnostics' ? 60_000 : 15_000)]),
    ...(body !== undefined && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (!response.ok) throw new AdminError(response.status)
  if (path === '/session') return undefined as T
  return response.json()
}

export const adminApi = {
  read: (signal: AbortSignal) => request<AdminOverview>('', 'GET', signal),
  login: (key: string, signal: AbortSignal) => request<void>('/session', 'POST', signal, { key }),
  logout: (signal: AbortSignal) => request<void>('/session', 'DELETE', signal),
  diagnose: (signal: AbortSignal) => request<Diagnosis>('/diagnostics', 'POST', signal, {}),
}
