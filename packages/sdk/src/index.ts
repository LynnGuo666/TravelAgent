import type { Action, Page, Task, TaskEvent, Trip, TripSummary, Version } from '@travel/domain'
import { readTaskEvents } from './events.js'

export type { Action, Page, Task, TaskEvent, Trip, TripSummary, Version } from '@travel/domain'

export type TravelClientOptions = {
  baseUrl: string
  /** Service credentials. Never embed in a web page or pass to the model. */
  apiKey?: string
  userId?: string
  /** Only for the owner of a shared trip. Mutually exclusive with service credentials. */
  tripToken?: string
  fetchImpl?: typeof fetch
  /** Timeout of one JSON operation, not the entire research task. */
  timeoutMs?: number
}
export type RequestOptions = { signal?: AbortSignal }
export type SubmitOptions = RequestOptions & { idempotencyKey?: string }
export type EventsOptions = RequestOptions & { after?: number }
export type Preferences = Record<string, unknown>
export type Config = { aiConfigured: boolean; authRequired: boolean; authenticated: boolean }
export type CreateTask = { message: string; preferences?: Preferences; demo?: boolean }
export type TripMessage = { message: string; revision: number }
export type TripAction = { revision: number; action: Action }
export type RestoreRequest = { revision: number; targetRevision: number }
export type Snapshot = { version: Version; page: Page; confirmed: boolean }

export class TravelApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'TravelApiError'
  }
}

function pathId(id: string): string {
  if (!id || id === '.' || id === '..') throw new TypeError('请提供有效的资源 ID')
  return encodeURIComponent(id)
}

function sequence(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError('序号应为非负整数')
  return String(n)
}

export function isTerminal(status: Task['status']): boolean {
  return status !== 'queued' && status !== 'running'
}

/** One client represents one session, service identity, or private link. */
export class TravelClient {
  readonly #baseUrl: string
  readonly #headers: Headers
  readonly #fetch: typeof fetch
  readonly #timeout: number
  readonly #credentials: RequestCredentials

  constructor({ baseUrl, apiKey, userId, tripToken, fetchImpl, timeoutMs = 30_000 }: TravelClientOptions) {
    const url = new URL(baseUrl)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new TypeError('API 地址应为不含凭据和查询参数的 HTTP(S) 地址')
    }
    if (userId !== undefined && (!userId.trim() || !apiKey)) {
      throw new TypeError('指定用户需要服务密钥和非空用户 ID')
    }
    if (apiKey && tripToken) throw new TypeError('行程令牌和服务密钥不能同时使用')
    this.#baseUrl = url.href.replace(/\/+$/, '')
    this.#headers = new Headers()
    if (apiKey) this.#headers.set('Authorization', 'Bearer ' + apiKey)
    if (userId) this.#headers.set('X-Travel-User', userId)
    if (tripToken) this.#headers.set('X-Trip-Token', tripToken)
    this.#fetch = fetchImpl ?? globalThis.fetch
    this.#timeout = timeoutMs
    this.#credentials = apiKey || tripToken ? 'omit' : 'same-origin'
  }

  async #request(
    path: string, options: SubmitOptions = {}, body?: object, method = body ? 'POST' : 'GET', after?: number,
  ): Promise<Response> {
    const stream = after !== undefined
    const headers = new Headers(this.#headers)
    headers.set('Accept', stream ? 'text/event-stream' : 'application/json')
    if (body) headers.set('Content-Type', 'application/json')
    if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey)
    if (stream) headers.set('Last-Event-ID', sequence(after))
    const signals = options.signal ? [options.signal] : []
    if (!stream) signals.push(AbortSignal.timeout(this.#timeout))
    const fetchImpl = this.#fetch
    const response = await fetchImpl(this.#baseUrl + '/v1/' + path, {
      method, headers, body: body && JSON.stringify(body), credentials: this.#credentials,
      signal: AbortSignal.any(signals), redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null)
      const error = payload?.error
      throw new TravelApiError(
        response.status,
        typeof error?.code === 'string' ? error.code : 'http_error',
        typeof error?.message === 'string' ? error.message : '旅行服务请求失败 (' + response.status + ')',
      )
    }
    return response
  }

  async #json<T>(path: string, options?: SubmitOptions, body?: object, method?: string): Promise<T> {
    const response = await this.#request(path, options, body, method)
    try {
      return await response.json() as T
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      throw new TravelApiError(response.status, 'invalid_response', '旅行服务返回了无效的 JSON')
    }
  }

  getConfig(options?: RequestOptions) {
    return this.#json<Config>('config', options)
  }

  createSession(key: string, options?: RequestOptions) {
    return this.#json<{ ok: true }>('session', options, { key })
  }

  createTask(input: CreateTask, options?: SubmitOptions) {
    return this.#json<Task>('tasks', options, input)
  }

  getTask(id: string, options?: RequestOptions) {
    return this.#json<Task>('tasks/' + pathId(id), options)
  }

  async *taskEvents(id: string, { signal, after = 0 }: EventsOptions = {}): AsyncGenerator<TaskEvent> {
    const response = await this.#request('tasks/' + pathId(id) + '/events', { signal }, undefined, 'GET', after)
    if (!response.body || !response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
      await response.body?.cancel()
      throw new TravelApiError(response.status, 'invalid_events', '旅行服务未返回事件流')
    }
    let cursor = after
    for await (const event of readTaskEvents(response.body)) {
      if (event.task.id !== id) throw new Error('任务事件属于其他任务')
      if (event.seq <= cursor) continue
      cursor = event.seq
      yield event
      if (isTerminal(event.task.status)) return
    }
  }

  cancelTask(id: string, options?: RequestOptions) {
    return this.#json<Task>('tasks/' + pathId(id) + '/cancel', options, {})
  }

  listTrips(options?: RequestOptions) {
    return this.#json<{ trips: TripSummary[] }>('trips', options)
  }

  getTrip(id: string, options?: RequestOptions) {
    return this.#json<Trip>('trips/' + pathId(id), options)
  }

  sendMessage(id: string, input: TripMessage, options?: SubmitOptions) {
    return this.#json<Task>('trips/' + pathId(id) + '/messages', options, input)
  }

  applyAction(id: string, input: TripAction, options?: RequestOptions) {
    return this.#json<Trip>('trips/' + pathId(id) + '/actions', options, input)
  }

  listVersions(id: string, options?: RequestOptions) {
    return this.#json<{ versions: Version[] }>('trips/' + pathId(id) + '/versions', options)
  }

  getVersion(id: string, revision: number, options?: RequestOptions) {
    return this.#json<Snapshot>('trips/' + pathId(id) + '/versions/' + sequence(revision), options)
  }

  restoreVersion(id: string, input: RestoreRequest, options?: RequestOptions) {
    return this.#json<Trip>('trips/' + pathId(id) + '/restore', options, input)
  }

  getPreferences(options?: RequestOptions) {
    return this.#json<{ preferences: Preferences }>('preferences', options)
  }

  setPreferences(preferences: Preferences, options?: RequestOptions) {
    return this.#json<{ preferences: Preferences }>('preferences', options, { preferences }, 'PUT')
  }
}
