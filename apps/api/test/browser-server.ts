// Deterministic model and read-only supplier for the browser suite only.
// Everything from model tool invocation through SQL and browser rendering is real.
import { serve } from '@hono/node-server'
import { createAgent, type ChatModel } from '@travel/agent'
import { settings } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker } from '@travel/worker'
import { createApi } from '../src/index.js'

const config = settings({ TRAVEL_PORT: '4193' })
const store = await Store.open(':memory:', config.base)
const call = (name: string, args: object) => ({
  content: '',
  calls: [{ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
})
const model: ChatModel = {
  async complete(messages) {
    const text = messages.filter((m) => m.role === 'user').at(-1)?.content
    if (text === '去杭州') return call('ask_user', { question: '这次打算住几晚？' })
    if (text === '改名为湖边慢行')
      return call('publish_page', { title: '湖边慢行', reply: '保留了你的酒店选择。' })
    if (messages.at(-1)?.role !== 'tool')
      return call('travel_search_stays', { city: '杭州', checkInDate: '2027-01-05', stayNights: 2 })
    return call('publish_page', {
      title: '杭州两晚',
      startDate: '2027-01-05',
      endDate: '2027-01-07',
      travellers: 1,
      reply: '已整理住宿方案。',
      blocks: [
        {
          id: 'hotel',
          title: '住宿',
          type: 'choices',
          kind: 'stay',
          options: [
            { id: 'a', ref: 'q1.1' },
            { id: 'b', ref: 'q1.2' },
          ],
          selectedId: 'a',
        },
        { id: 'budget', title: '费用', type: 'budget' },
      ],
    })
  },
}
const worker = createWorker(store, {
  pollMs: 50,
  run: createAgent({ model }),
  tools: [
    {
      name: 'travel_search_stays',
      inputSchema: { type: 'object' },
      description: '测试酒店',
      async execute() {
        return {
          ok: true,
          queriedAt: '2026-12-28T10:00:00+08:00',
          hotels: ['临湖小院', '西溪小屋'].map((name, index) => ({
            id: String(index + 1),
            name,
            provider: '测试供应商',
            checkInDate: '2027-01-05',
            stayNights: 2,
            currency: 'CNY',
            totalPrice: index ? 176 : 217,
            nightlyPrice: index ? 88 : 108.5,
            priceComplete: true,
            hasPrice: true,
          })),
        }
      },
    },
  ],
})
const controller = new AbortController()
const app = createApi(store, config, { onCancel: worker.cancel, eventPollMs: 30, aiConfigured: true })
const http = serve({ hostname: config.host, port: config.port, fetch: app.fetch })
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.once(sig, () => {
    controller.abort()
    http.close()
  })
await worker.serve(controller.signal)
await store.close()
