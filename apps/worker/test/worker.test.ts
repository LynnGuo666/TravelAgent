import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { Store } from '@travel/store'
import { calculateBudget } from '@travel/domain'
import { createWorker } from '../src/index.js'

const user = { owner: 'tester' }
let store: Store
beforeEach(async () => {
  store = await Store.open(':memory:', 'http://localhost:4180')
})
afterEach(() => store.close())

it('示例不经过模型，预算在用户选房后重算', async () => {
  const run = vi.fn()
  const task = await store.jobs.submit(user, { message: '体验', demo: true })
  const worker = createWorker(store, { tools: [], run })
  await worker.once()
  expect(run).not.toHaveBeenCalled()
  const a = await store.trip(user, task.tripId)
  expect(a.page!.blocks.map((b) => b.type)).toContain('map')
  expect(calculateBudget(a.page!).totals[0].estimated).toBe(724)
  const b = await store.act(user, a.id, a.revision, { type: 'select', blockId: 'room', optionId: 'water' })
  expect(calculateBudget(b.page!).totals[0].estimated).toBe(854)
})
it('其他进程发出的取消通过租约检查中断运行中的调用', async () => {
  const task = await store.jobs.submit(user, { message: '行程' })
  let enter!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve })
  let interrupted = false
  const worker = createWorker(store, {
    tools: [],
    heartbeatMs: 15,
    run: async (input) => {
      enter()
      await new Promise((resolve) => input.signal.addEventListener('abort', resolve, { once: true }))
      interrupted = true
      return { reply: '过期回复', page: null }
    },
  })
  const pending = worker.once()
  await entered
  await store.jobs.cancel(user, task.id)
  await pending
  expect(interrupted).toBe(true)
  expect((await store.jobs.get(user, task.id)).status).toBe('cancelled')
  expect((await store.trip(user, task.tripId)).messages).toHaveLength(1)
})
it('服务停止会重新排队，完成后重复领取无效，错误不透传凭据', async () => {
  const controller = new AbortController()
  const task = await store.jobs.submit(user, { message: '行程' })
  await createWorker(store, {
    tools: [],
    run: async () => {
      controller.abort()
      return { page: null, reply: '已取消' }
    },
  }).once(controller.signal)
  expect((await store.jobs.get(user, task.id)).status).toBe('queued')
  const worker = createWorker(store, {
    tools: [],
    run: async () => {
      throw new Error('SENSITIVE_KEY')
    },
  })
  await worker.once()
  const failed = await store.jobs.get(user, task.id)
  expect(failed.status).toBe('failed')
  expect(failed.error).not.toContain('SENSITIVE_KEY')
  expect(await worker.once()).toBe(false)
})
