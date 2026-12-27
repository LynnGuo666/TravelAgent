import type { AdminOverview, SourcePolicy } from '@travel/domain'

export type Diagnosis = { lines: string[]; ok: boolean }
export type CredentialChanges = Record<string, string | null>
type SourceUpdate = { revision: number; policy: SourcePolicy; credentials?: CredentialChanges }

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
  diagnose: (signal: AbortSignal, extended = false) =>
    request<Diagnosis>('/diagnostics', 'POST', signal, extended ? { extended } : {}),
  async save(update: SourceUpdate, signal: AbortSignal) {
    try {
      const data = await request<AdminOverview>('/sources', 'PUT', signal, update)
      return { data, conflict: false }
    } catch (error) {
      if (!(error instanceof AdminError) || error.status !== 409) throw error
      // Never replay a credential change against a new revision without review.
      return { data: await adminApi.read(signal), conflict: true }
    }
  },
}
