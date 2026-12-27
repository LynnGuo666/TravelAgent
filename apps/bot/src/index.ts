import { isTerminal, TravelApiError, type Task, type TravelClient } from '@travel/sdk'
import { BotStore, type Reply, type Work } from './store.js'
import { parseFeishu, type FeishuEvent } from './incoming.js'

export { BotStore, type Reply } from './store.js'
export { parseFeishu, type FeishuEvent } from './incoming.js'

type Api = Pick<TravelClient, 'createTask' | 'sendMessage' | 'getTrip' | 'getTask' | 'cancelTask'>

export type BotOptions = {
  appId: string
  allowedOpenIds?: ReadonlySet<string>
  store: BotStore
  client: (actor: string) => Api
  send: (message: Reply) => Promise<void>
  warn?: (message: string) => void
}

const help = [
  '告诉我想去哪、什么时候去，以及你的偏好，我会整理好行程后把私密页面发给你。',
  '直接接着说可以调整当前行程。另开计划请发「新行程：去杭州两天」。',
  '发「进度」查看当前任务，发「取消任务」停止研究。',
].join('\n')

function resultText(task: Task): string {
  if (task.status === 'cancelled') return '这次研究已取消。'
  if (task.status === 'failed') return '这次没能完成研究。可以直接补充需求再试一次。'
  if (!isTerminal(task.status)) return task.progress || '我还在研究，完成后会再发消息。'
  const intro = task.status === 'needs_input' ? '需要再确认一下你的需求。' : '行程已整理好。'
  const summary = task.reply?.trim().slice(0, 1200)
  return [summary || intro, task.url].filter(Boolean).join('\n')
}

function failureMessage(status: number) {
  switch (status) {
    case 401:
    case 403: return '旅行服务暂时无法认证，请联系管理员。'
    case 404: return '当前行程已不可用，请用「新行程：…」开启新的计划。'
    case 409: return '行程有了新变化。请发「进度」核对当前任务，再告诉我想怎么改。'
    case 422: return '暂时无法处理这条请求，请检查描述和日期后重试。'
    default: return '暂时联系不上旅行服务，请稍后发「进度」确认任务状态。'
  }
}

/** A single scheduler drives the durable inbox and outbox for this app. */
export class TravelBot {
  readonly #options: BotOptions
  readonly #store: BotStore
  #running?: Promise<void>
  #nextPrune = 0

  constructor(options: BotOptions) {
    this.#options = options
    this.#store = options.store
    this.#store.bind(options.appId)
  }

  // Acknowledge Feishu as soon as the event is durable, without waiting for the agent.
  receive(event: FeishuEvent): boolean {
    const incoming = parseFeishu(this.#options.appId, event, this.#options.allowedOpenIds)
    return incoming ? this.#store.receive(incoming) : false
  }

  tick(now = Date.now()): Promise<void> {
    if (!this.#running) this.#running = this.#pump(now).finally(() => { this.#running = undefined })
    return this.#running
  }

  async #process(job: Work, now: number) {
    const pollAt = now + 4000
    const api = this.#options.client(job.actor)

    if (job.command === 'help') return this.#store.finish(job, now, help)
    const current = this.#store.session(job.actor)
    if (job.command === 'status' || job.command === 'cancel') {
      if (!current) return this.#store.finish(job, now, '还没有行程。\n' + help)
      const task = await api.getTask(current.taskId)
      if (job.command === 'cancel' && !isTerminal(task.status)) {
        const updated = await api.cancelTask(current.taskId)
        return this.#store.finish(job, now, resultText(updated), updated.status === 'cancelled' ? current.taskId : undefined)
      }
      return this.#store.finish(job, now, resultText(task))
    }

    if (job.taskId) {
      const task = await api.getTask(job.taskId)
      if (isTerminal(task.status)) return this.#store.finish(job, now, resultText(task))
      return this.#store.defer(job, pollAt)
    }

    const submit = { idempotencyKey: job.id }
    let task: Task
    if (job.command === 'new' || !current) {
      task = await api.createTask({ message: job.text }, submit)
    } else {
      const tripId = job.tripId ?? current.tripId
      let revision = job.revision
      if (revision === null) {
        const trip = await api.getTrip(tripId)
        if (trip.task && !isTerminal(trip.task.status)) return this.#store.defer(job, pollAt)
        revision = trip.revision
        this.#store.rememberRevision(job.id, tripId, revision)
      }
      task = await api.sendMessage(tripId, { message: job.text, revision }, submit)
    }

    const finished = isTerminal(task.status)
    this.#store.track(
      job, { taskId: task.id, tripId: task.tripId }, pollAt,
      finished ? undefined : '收到，我会整理好行程后把私密页面发到这里。',
    )
    if (finished) this.#store.finish(job, now, resultText(task))
  }

  async #pump(now: number) {
    if (now >= this.#nextPrune) {
      this.#store.prune(now)
      this.#nextPrune = now + 24 * 3600 * 1000
    }
    await Promise.all(this.#store.work(now).map(async job => {
      try {
        await this.#process(job, now)
      } catch (error) {
        const status = error instanceof TravelApiError ? error.status : 0
        const rejected = status >= 400 && status < 500 && status !== 408 && status !== 429
        if (rejected || job.failures >= 12) {
          this.#options.warn?.('旅行请求中断，HTTP ' + status)
          this.#store.finish(job, now, failureMessage(status))
        } else {
          this.#store.retry(job, now)
        }
      }
    }))

    await Promise.all(this.#store.deliveries(now).map(async ({ uuid, replyTo, text, failures }) => {
      try {
        await this.#options.send({ uuid, replyTo, text })
        this.#store.sent(uuid)
      } catch {
        if (failures >= 12) {
          this.#options.warn?.('飞书消息多次投递失败，请检查机器人权限。')
          this.#store.sent(uuid)
        } else {
          this.#store.retryDelivery({ uuid, replyTo, text, failures }, now)
        }
      }
    }))
  }

  async close() {
    await this.#running
    this.#store.close()
  }
}
