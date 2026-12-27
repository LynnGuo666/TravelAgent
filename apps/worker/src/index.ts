import { setTimeout as sleep } from 'node:timers/promises'
import { AgentError, ModelError, runAgent } from '@travel/agent'
import type { AgentInput, AgentResult, Tool } from '@travel/domain'
import { createProviders } from '@travel/providers'
import type { Job, Store } from '@travel/store'
import { example } from './example.js'

export type Runner = (input: AgentInput) => Promise<AgentResult>
type Options = {
  run?: Runner
  tools?: Tool[]
  concurrency?: number
  leaseMs?: number
  heartbeatMs?: number
  pollMs?: number
}
const unavailable = '旅行服务暂时不可用，之前的行程已保留。请稍后重试。'

export function createWorker(store: Store, options: Options = {}) {
  const run = options.run ?? runAgent
  const tools = options.tools ?? createProviders()
  const jobs = store.jobs
  const lease = options.leaseMs ?? 30000
  const controllers = new Map<string, AbortController>()
  async function execute(job: Job, shutdown: AbortSignal) {
    const controller = new AbortController()
    controllers.set(job.id, controller)
    const signal = AbortSignal.any([controller.signal, shutdown])
    let renewing = false
    const heartbeat = setInterval(async () => {
      if (renewing) return
      renewing = true
      try {
        if (!(await jobs.renew(job, lease))) controller.abort()
      } catch {
        controller.abort()
      } finally {
        renewing = false
      }
    }, options.heartbeatMs ?? 2000)
    try {
      signal.throwIfAborted()
      const result = job.demo
        ? example()
        : await run({
            history: job.history,
            previous: job.previous,
            preferences: job.preferences,
            message: job.message,
            signal,
            tools,
            now: new Date(Date.now() + 8 * 3600_000).toISOString().replace('Z', '+08:00'),
            async onProgress(message) {
              if (!(await jobs.progress(job, message))) controller.abort()
              signal.throwIfAborted()
            },
          })
      signal.throwIfAborted()
      await jobs.finish(job, result)
    } catch (error) {
      if (signal.aborted) {
        // A cancelled or reclaimed task no longer owns its lease, so release becomes a no-op.
        await jobs.release(job)
      } else {
        await jobs.fail(
          job,
          error instanceof AgentError || error instanceof ModelError ? error.message : unavailable,
        )
      }
    } finally {
      clearInterval(heartbeat)
      if (controllers.get(job.id) === controller) controllers.delete(job.id)
    }
  }
  async function once(signal: AbortSignal = new AbortController().signal) {
    if (signal.aborted) return false
    const job = await jobs.claim(lease)
    if (!job) return false
    await execute(job, signal)
    return true
  }
  async function loop(signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        if (await once(signal)) continue
      } catch {
        console.error('任务队列连接暂不可用，稍后重试。')
      }
      await sleep(options.pollMs ?? 650, undefined, { signal }).catch(() => {})
    }
  }
  return {
    once,
    cancel(id: string) {
      controllers.get(id)?.abort()
    },
    async serve(signal: AbortSignal) {
      await Promise.all(Array.from({ length: options.concurrency ?? 2 }, () => loop(signal)))
    },
  }
}
