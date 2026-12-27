import { Ajv, type ValidateFunction } from 'ajv'
import { z } from 'zod'
import { type ChatMessage, type ChatModel, type ToolCall, type FunctionSpec, modelFromEnv } from '@travel/ai'
import type { AgentInput, AgentResult, Tool } from '@travel/domain'
import { appendRound, context, internalTools, modelText, turnContext } from './context.js'
import { describeSavedPoints } from './locations.js'
import { EvidenceBook, forModel } from './evidence.js'
import { dateCorrection, expiredDate } from './live-dates.js'
import { ask, composePage, DraftError, readBlock, review } from './page.js'

export { ModelError } from '@travel/ai'
export type { ChatModel } from '@travel/ai'
export type AgentDiagnostic = {
  event: 'invalid_output' | 'tool_error' | 'no_tool_call'
  tool?: string
  issues?: string[]
}
export type AgentOptions = {
  onDiagnostic?: (event: AgentDiagnostic) => void
  model?: ChatModel
  maxRounds?: number
  maxCalls?: number
  parallelism?: number
  toolTimeoutMs?: number
  timeoutMs?: number
}

export class AgentError extends Error {
  constructor(readonly code: 'AGENT_LIMIT' | 'AGENT_INVALID_OUTPUT' | 'AGENT_INVALID_TOOLS', message: string) {
    super(message)
    this.name = 'AgentError'
  }
}

export function isAIConfigured(): boolean {
  try {
    modelFromEnv()
    return true
  } catch {
    return false
  }
}

function bounded(value: number | undefined, fallback: number, max: number) {
  return value !== undefined && Number.isInteger(value) ? Math.max(1, Math.min(value, max)) : fallback
}

function registry(tools: Tool[]) {
  const ajv = new Ajv({ strict: false, ownProperties: true })
  const executable = new Map<string, { tool: Tool; validate: ValidateFunction }>()
  const specs: FunctionSpec[] = [...internalTools]
  for (const tool of tools) {
    try {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(tool.name) || specs.some(item => item.name === tool.name)) {
        throw new Error()
      }
      const schema = { ...tool.inputSchema }
      if (schema.properties && schema.additionalProperties == null) schema.additionalProperties = false
      executable.set(tool.name, { tool, validate: ajv.compile(schema) })
      specs.push({ name: tool.name, description: tool.description, parameters: schema })
    } catch {
      throw new AgentError('AGENT_INVALID_TOOLS', '旅行工具注册失败，请检查名称和参数定义。')
    }
  }
  return { executable, specs }
}

function parseArgs(call: ToolCall): Record<string, unknown> {
  const isPage = call.name === 'publish_page'
  if (call.arguments.length > (isPage ? 100_000 : 8000)) throw new DraftError('工具输入过长，请只传必要信息')
  try {
    const value: unknown = JSON.parse(call.arguments, (key, field) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error()
      return field
    })
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error()
    return value as Record<string, unknown>
  } catch {
    throw new DraftError('工具参数必须为完整 JSON 对象')
  }
}

function invalid(error: unknown) {
  if (error instanceof DraftError) return { ok: false, reason: error.message.slice(0, 500) }
  if (error instanceof z.ZodError) {
    return { ok: false, issues: error.issues.slice(0, 6).map(i => i.path.join('.') + ' ' + i.message.slice(0, 160)) }
  }
  return { ok: false, reason: '工具暂不可用，不能将调用失败理解为没有库存。可尝试其他来源或说明限制。' }
}

/** Race cancellation even when an adapter cannot interrupt a pending upstream request. */
async function cancellable<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let stop!: () => void
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([run(), aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

function key(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(key).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ':' + key(v)).join(',') + '}'
  return JSON.stringify(value)
}

const labels = new Map([
  ['travel_search_transport', '查询班次与票价'], ['travel_search_stays', '核查住宿报价'],
  ['travel_search_attractions', '核对门票日期'], ['travel_search_places', '查找沿途地点'],
  ['travel_map_geocode', '定位地点'], ['travel_map_reverse_geocode', '核对地址'],
  ['travel_map_search_places', '查找附近地点'], ['travel_map_directions', '检查交通衔接'],
  ['travel_trip_search', '查询 Trip.com'], ['travel_trip_discover', '检查 Trip.com 服务'],
  ['review_results', '比较备选方案'], ['read_block', '核对已有安排'],
])

async function work(input: AgentInput, options: AgentOptions, signal: AbortSignal): Promise<AgentResult> {
  const model = options.model ?? modelFromEnv()
  const { specs, executable } = registry(input.tools)
  function diagnostic(event: AgentDiagnostic['event'], call?: ToolCall, error?: unknown) {
    if (!options.onDiagnostic) return
    // Only approved tool names, schema paths and categories reach the diagnostics sink.
    const tool = specs.find(spec => spec.name === call?.name)?.name
    const issues = error instanceof z.ZodError
      ? error.issues.slice(0, 6).map(issue => issue.path.join('.') + '/' + issue.code)
      : error instanceof DraftError ? [error.kind] : undefined
    options.onDiagnostic({ event, tool, issues })
  }
  const maxRounds = bounded(options.maxRounds, 14, 40)
  const maxCalls = bounded(options.maxCalls, 36, 100)
  const parallelism = bounded(options.parallelism, 4, 8)
  const book = new EvidenceBook()
  const cache = new Map<string, Promise<unknown>>()
  const base = context(input)
  const rounds: ChatMessage[][] = []
  const finalTools = specs.filter(s => s.name === 'publish_page' || s.name === 'ask_user')
  const startTime = Date.now()
  const timeBudget = bounded(options.timeoutMs, 360_000, 1_800_000)
  const reserveRounds = Math.min(3, Math.max(1, Math.floor(maxRounds / 3)))
  const seen = new Set<string>()
  const failed = new Map<string, number>()
  const rejectedDates = new Set<string>()
  let callsLeft = maxCalls
  let corrections = 0
  let stalled = 0
  let closing = false
  let progressed = false

  async function research(call: ToolCall) {
    const args = parseArgs(call)
    const cacheKey = call.name + key(args)
    if (call.name === 'review_results') {
      const { queryId, keyword, offset } = review.parse(args)
      const reply = book.review(queryId, keyword, offset)
      if (reply.items?.length && !seen.has(cacheKey)) progressed = true
      seen.add(cacheKey)
      return reply
    }
    if (call.name === 'read_block') {
      const { blockId, keyword = '', offset = 0 } = readBlock.parse(args)
      const index = input.previous?.blocks.findIndex(b => b.id === blockId) ?? -1
      const block = input.previous?.blocks[index]
      if (!block) throw new DraftError('未找到旧块，请核对 blockId')
      if (!seen.has(cacheKey)) progressed = true
      seen.add(cacheKey)
      if (block.type === 'choices') {
        const term = keyword.trim().toLowerCase()
        const matches = term ? block.options.filter(o =>
          [o.title, o.subtitle, o.origin, o.destination, o.departureAt, o.arrivalAt, o.id]
            .some(value => value?.toLowerCase().includes(term))) : block.options
        return forModel({ ...block, count: matches.length, offset, options: matches.slice(offset, offset + 12) })
      }
      return forModel(describeSavedPoints(block, index))
    }
    if (call.name === 'publish_page' || call.name === 'ask_user') {
      throw new DraftError('查询后请单独发起一次 publish_page 或 ask_user，本次未发布')
    }
    const entry = executable.get(call.name)
    if (!entry) throw new DraftError('未知工具，请从已提供的函数中选择')
    if (!entry.validate(args)) {
      throw new DraftError('参数错误 ' + (entry.validate.errors ?? []).slice(0, 4)
        .map(e => e.instancePath + ' ' + e.message).join('，'))
    }
    const expired = expiredDate(call.name, args, input.now)
    if (expired) {
      // Give the model one chance to correct its calendar before the stall limit.
      if (!rejectedDates.size) progressed = true
      rejectedDates.add(expired)
      throw new DraftError(dateCorrection(expired, input.now), 'past_date')
    }
    if ((failed.get(cacheKey) ?? 0) >= 2) throw new DraftError('本次查询已失败两次，请换用其他来源或交付已核实内容')
    const hit = cache.get(cacheKey)
    if (hit) return hit
    const controller = AbortSignal.any([signal, AbortSignal.timeout(bounded(options.toolTimeoutMs, 50_000, 120_000))])
    const result = cancellable(() => entry.tool.execute(args, controller), controller)
      .then(data => book.collect(call.name, args, data))
    cache.set(cacheKey, result)
    try {
      const answer = await result
      if (!answer || (typeof answer === 'object' && 'ok' in answer && answer.ok === false)) {
        cache.delete(cacheKey)
        failed.set(cacheKey, (failed.get(cacheKey) ?? 0) + 1)
      } else if (!(typeof answer === 'object' && 'count' in answer && answer.count === 0)) {
        progressed = true
      }
      return answer
    } catch (error) {
      cache.delete(cacheKey)
      failed.set(cacheKey, (failed.get(cacheKey) ?? 0) + 1)
      if (controller.aborted && !signal.aborted) throw new DraftError('查询超时，未能确认结果')
      throw error
    }
  }

  for (let turnIndex = 0; turnIndex < maxRounds; turnIndex++) {
    signal.throwIfAborted()
    const remaining = maxRounds - turnIndex
    const researchTurns = remaining - reserveRounds
    // Time, request count and consecutive no-op rounds can all force an early
    // handoff. Keep the original hard limits, including time to fix validation.
    closing ||= researchTurns <= 0 || callsLeft === 0 || stalled >= 2 ||
      Date.now() - startTime >= timeBudget - Math.min(timeBudget * 0.3, 100_000)
    const progress = input.previous ? '核对已有选择和新要求' : '理解出行需求'
    await input.onProgress(closing ? '核对结果' : turnIndex === 0 ? progress : '整理查询结果')
    const messages = turnContext(base, rounds, {
      closing, remaining, callsLeft, researchTurns, stalled,
      ledger: closing || rounds.length < turnIndex ? book.snapshot() : [],
    })
    const turn = await cancellable(() => model.complete(messages, closing ? finalTools : specs, signal), signal)
    signal.throwIfAborted()
    const calls = turn.calls
    if (!calls.length) {
      diagnostic('no_tool_call')
      appendRound(rounds, [
        { role: 'assistant', content: turn.content.slice(0, 2000), calls: [] },
        { role: 'user', content: '页面尚未更新。请调用提供的工具，提交用 publish_page，需要信息用 ask_user。' },
      ])
      corrections++
    } else if (calls.length === 1 && ['publish_page', 'ask_user'].includes(calls[0]!.name)) {
      const call = calls[0]!
      try {
        const args = parseArgs(call)
        if (call.name === 'ask_user') return { reply: ask.parse(args).question, page: null }
        const result = composePage(args, input.previous, book, input.now)
        const page = result.page
        if (!input.previous && page && rejectedDates.size && page.blocks.every(b => b.type === 'text')) {
          const expired = [page.startDate, page.endDate].find(day => day && rejectedDates.has(day))
          if (expired) throw new DraftError(dateCorrection(expired, input.now), 'past_date')
        }
        return result
      } catch (error) {
        if (!(error instanceof z.ZodError || error instanceof DraftError)) throw error
        diagnostic('invalid_output', call, error)
        appendRound(rounds, [
          { role: 'assistant', content: '', calls: [call] },
          { role: 'tool', callId: call.id, content: modelText(invalid(error), 1500) },
        ])
        corrections++
      }
    } else {
      if (closing || calls.length > 16) {
        // Do not execute model requests for hidden tools. Leave a repair turn.
        closing = true
        appendRound(rounds, [{ role: 'user', content: '本次查询未执行，请仅调用 publish_page 或 ask_user 完成交付。' }])
        continue
      }
      const allowed = Math.min(calls.length, callsLeft)
      callsLeft -= allowed
      progressed = false
      const actions = new Set(calls.map(c => labels.get(c.name) ?? '查阅旅行资料'))
      await input.onProgress([...actions].slice(0, 4).join('、'))
      const replies = new Array<ChatMessage>(calls.length)
      let next = 0
      await Promise.all(Array.from({ length: Math.min(calls.length, parallelism) }, async () => {
        while (next < calls.length) {
          signal.throwIfAborted()
          const index = next++
          const call = calls[index]!
          const result = index >= allowed ? { ok: false, reason: '查询额度已用完，请根据已有结果交付。' }
            : await research(call).catch(error => {
              diagnostic('tool_error', call, error)
              return invalid(error)
            })
          signal.throwIfAborted()
          const content = modelText(result, Math.min(10_000, Math.floor(32_000 / calls.length)))
          replies[index] = { role: 'tool', callId: call.id, content }
        }
      }))
      stalled = progressed ? 0 : stalled + 1
      appendRound(rounds, [{ role: 'assistant', content: '', calls }, ...replies])
    }
    if (corrections > 3) throw new AgentError('AGENT_INVALID_OUTPUT', '模型未生成可验证的行程，本次内容未保存。')
  }
  throw new AgentError('AGENT_LIMIT', '本次研究达到查询上限，请缩小范围后重试。')
}

export function createAgent(options: AgentOptions = {}) {
  return async (input: AgentInput): Promise<AgentResult> => {
    const timer = AbortSignal.timeout(bounded(options.timeoutMs, 360_000, 1_800_000))
    const signal = AbortSignal.any([input.signal, timer])
    try {
      return await cancellable(() => work(input, options, signal), signal)
    } catch (error) {
      input.signal.throwIfAborted()
      if (timer.aborted) throw new AgentError('AGENT_LIMIT', '本次研究超时，行程未更改。')
      throw error
    }
  }
}

export const runAgent = createAgent()
