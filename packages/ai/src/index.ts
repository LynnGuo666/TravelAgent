import { setTimeout as sleep } from 'node:timers/promises'

/** A model adapter does not receive the tool implementations, database or task owner. */
export type FunctionSpec = {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type ToolCall = { id: string; name: string; arguments: string }
export type AssistantTurn = { content: string; calls: ToolCall[] }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | ({ role: 'assistant' } & AssistantTurn)
  | { role: 'tool'; callId: string; content: string }

export interface ChatModel {
  complete(
    messages: readonly ChatMessage[],
    functions: readonly FunctionSpec[],
    signal: AbortSignal,
  ): Promise<AssistantTurn>
}

export type ChatOptions = {
  baseURL: string
  apiKey?: string
  model: string
  timeoutMs?: number
  retries?: number
  fetchImpl?: typeof fetch
}

export class ModelError extends Error {
  constructor(
    readonly code: 'AI_NOT_CONFIGURED' | 'AI_UNAVAILABLE' | 'AI_INVALID_REPLY' | 'AI_TRUNCATED' | 'AI_REFUSED',
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ModelError'
  }
}

function endpoint(options: ChatOptions) {
  const url = URL.parse(options.baseURL)
  const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!options.model.trim() || (!local && !options.apiKey?.trim()) || !url) {
    throw new ModelError(
      'AI_NOT_CONFIGURED',
      '旅行模型未配置，请检查 TRAVEL_AI_BASE_URL、TRAVEL_AI_MODEL 和 TRAVEL_AI_API_KEY。',
    )
  }
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new ModelError('AI_NOT_CONFIGURED', '模型地址需要使用 HTTPS 或本机回环地址，不可包含凭据或查询参数。')
  }
  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions'
  return url
}

function toWire(message: ChatMessage) {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.callId, content: message.content }
  }
  if (message.role !== 'assistant') return message
  return {
    role: 'assistant',
    content: message.content || null,
    tool_calls: message.calls.length ? message.calls.map(({ id, name, arguments: args }) => ({
      id, type: 'function', function: { name, arguments: args },
    })) : undefined,
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseTurn(payload: unknown): AssistantTurn {
  const invalid = () => new ModelError('AI_INVALID_REPLY', '旅行模型的回复格式无效，请检查模型的工具调用支持。')
  if (!isObject(payload) || !Array.isArray(payload.choices)) throw invalid()
  const choice: unknown = payload.choices[0]
  if (!isObject(choice) || !isObject(choice.message)) throw invalid()
  if (choice.finish_reason === 'length') {
    throw new ModelError('AI_TRUNCATED', '旅行模型的回复超长，未保存不完整的行程。')
  }
  if (choice.finish_reason === 'content_filter' || choice.message.refusal) {
    throw new ModelError('AI_REFUSED', '旅行模型无法处理这条请求，请调整描述。')
  }
  const content = typeof choice.message.content === 'string' ? choice.message.content : ''
  const raw = choice.message.tool_calls ?? []
  if (!Array.isArray(raw) || (!content.trim() && raw.length === 0)) throw invalid()
  const ids = new Set<string>()
  const calls = raw.map((call: unknown) => {
    if (!isObject(call) || !isObject(call.function) || typeof call.id !== 'string' ||
        !call.id || call.id.length > 256 || ids.has(call.id) ||
        typeof call.function.name !== 'string' || typeof call.function.arguments !== 'string') {
      throw invalid()
    }
    ids.add(call.id)
    return { id: call.id, name: call.function.name, arguments: call.function.arguments }
  })
  return { content, calls }
}

/** Read a bounded non-streaming reply. Never pass the upstream error body through to task events. */
async function readReply(response: Response): Promise<AssistantTurn> {
  if (!response.body) throw new ModelError('AI_INVALID_REPLY', '旅行模型没有返回内容。')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > 2_000_000) {
        await reader.cancel()
        throw new ModelError('AI_INVALID_REPLY', '旅行模型单次回复超出大小限制。')
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
  try {
    return parseTurn(JSON.parse(text + decoder.decode()))
  } catch (error) {
    if (error instanceof ModelError) throw error
    throw new ModelError('AI_INVALID_REPLY', '旅行模型返回的内容无法解析。')
  }
}

function backoff(attempt: number, retryAfter?: string | null) {
  const seconds = Number(retryAfter)
  const until = retryAfter && !Number.isFinite(seconds)
    ? Date.parse(retryAfter) - Date.now()
    : seconds * 1000
  return until > 0 ? until : 350 * 2 ** attempt + Math.random() * 150
}

/** Configure once per task. An adapter only retries a failed read from the model, never a tool. */
export function createChatModel(options: ChatOptions): ChatModel {
  const url = endpoint(options)
  const retries = Number.isFinite(options.retries) ? Math.max(0, Math.min(3, Math.floor(options.retries!))) : 2
  const fetchImpl = options.fetchImpl ?? fetch
  return {
    async complete(messages, functions, signal) {
      const body = JSON.stringify({
        model: options.model,
        messages: messages.map(toWire),
        ...(functions.length && {
          tools: functions.map(spec => ({ type: 'function', function: spec })),
          tool_choice: 'auto',
        }),
        stream: false,
      })
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 90_000)])
        let retryAfter: string | null = null
        let failure: ModelError
        try {
          const response = await fetchImpl(url, {
            method: 'POST', redirect: 'error', signal: requestSignal,
            headers: {
              'Content-Type': 'application/json',
              ...(options.apiKey && { Authorization: 'Bearer ' + options.apiKey }),
            },
            body,
          })
          if (response.ok) return await readReply(response)
          retryAfter = response.headers.get('retry-after')
          await response.body?.cancel()
          failure = new ModelError(
            'AI_UNAVAILABLE', '旅行模型请求失败（HTTP ' + response.status + '）。', response.status,
          )
          if (![408, 409, 429, 500, 502, 503, 504].includes(response.status)) throw failure
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof ModelError) throw error
          failure = new ModelError('AI_UNAVAILABLE', requestSignal.aborted
            ? '等待旅行模型回复超时，请稍后重试。' : '暂时无法连接旅行模型。')
        }
        const delay = backoff(attempt, retryAfter)
        if (attempt >= retries || delay > 10_000) throw failure
        await sleep(delay, undefined, { signal }).catch(() => signal.throwIfAborted())
      }
    },
  }
}

export function modelFromEnv(env: NodeJS.ProcessEnv = process.env): ChatModel {
  return createChatModel({
    baseURL: env.TRAVEL_AI_BASE_URL?.trim() ?? '',
    apiKey: env.TRAVEL_AI_API_KEY?.trim() ?? '',
    model: env.TRAVEL_AI_MODEL?.trim() ?? '',
  })
}
