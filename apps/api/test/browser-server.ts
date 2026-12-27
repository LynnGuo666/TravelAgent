// Deterministic model and read-only supplier for the browser suite only.
// Everything from model tool invocation through SQL and browser rendering is real.
import { serve } from '@hono/node-server'
import { createAgent, type ChatModel } from '@travel/agent'
import { settings } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker } from '@travel/worker'
import { createApi } from '../src/index.js'

// In-memory test instance. No external gateway, credentials or real self-check requests.
process.env.TRAVEL_MCP_BASE = ''
const config = settings({
  TRAVEL_PORT: '4193',
  TRAVEL_ADMIN_PASSWORD: 'browser-test-admin-only',
  TRAVEL_CREDENTIAL_KEY: 'ab'.repeat(32),
})
const store = await Store.open(':memory:', config.base)
const call = (name: string, args: object) => ({
  content: '',
  calls: [{ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
})
const model: ChatModel = {
  async complete(messages) {
    const text = messages.filter((m) => m.role === 'user').at(-1)?.content
    if (text === '去杭州' || text === '我想去北京')
      return call('ask_user', { question: '什么时候去，有什么打算？' })
    if (text === '改名为湖边慢行')
      return call('publish_page', { title: '湖边慢行', reply: '保留了你的酒店选择。' })
    const train =
      text === '1 月 5 日上海去北京，哪趟高铁下午三点前能到？' ||
      (text === '1 月 5 日从上海出发，找下午三点前到的高铁。' &&
        messages.some((m) => m.role === 'user' && m.content.includes('我想去北京')))
    const flight = text === '1 月 5 日上海飞北京，下午三点前落地的航班有哪些？'
    const both = text === '1 月 5 日上海到北京，下午三点前到，坐高铁还是飞机划算？'
    if (train || flight || both) {
      if (messages.at(-1)?.role !== 'tool')
        return call('travel_search_transport', {
          originCity: '上海',
          destination: '北京',
          startDate: '2027-01-05',
          oneWay: true,
          travelTypes: train ? ['train'] : flight ? ['flight'] : ['train', 'flight'],
          arriveBy: '15:00',
        })
      const options = [
        ...(!flight ? [{ id: 'train', ref: 'q1.1', recommended: train }] : []),
        ...(!train ? [{ id: 'flight', ref: both ? 'q1.2' : 'q1.1', recommended: true }] : []),
      ]
      return call('publish_page', {
        title: '上海到北京',
        reply: '班次已更新。',
        travellers: 1,
        startDate: '2027-01-05',
        endDate: '2027-01-05',
        blocks: [
          {
            id: 'leg',
            type: 'choices',
            kind: 'transport',
            title: '去程',
            options,
            selectedId: train ? 'train' : 'flight',
          },
          { id: 'cost', type: 'budget', title: '票价' },
        ],
      })
    }
    if (text === '就坐这趟车，下午再帮我安排去景山公园走走。')
      return call('publish_page', {
        title: '北京半日游',
        reply: '保留了去程高铁，补上了下午的安排。',
        blocks: [
          {
            id: 'day',
            type: 'timeline',
            date: '2027-01-05',
            title: '到达北京',
            items: [
              { choiceId: 'leg', title: '去程' },
              { time: '15:00', title: '景山公园散步' },
            ],
          },
        ],
        order: ['leg', 'day', 'cost'],
      })
    if (text === '杭州返沪') {
      if (messages.at(-1)?.role !== 'tool')
        return call('travel_search_transport', {
          originCity: '杭州',
          destination: '上海',
          startDate: '2027-01-07',
        })
      return call('publish_page', {
        title: '返程备选',
        reply: '两班车供选择',
        startDate: '2027-01-07',
        endDate: '2027-01-07',
        blocks: [
          {
            type: 'choices',
            kind: 'transport',
            id: 'home',
            title: '返程',
            options: [
              { id: 'late', ref: 'q1.1' },
              { id: 'early', ref: 'q1.2' },
            ],
            selectedId: 'late',
          },
          {
            type: 'timeline',
            date: '2027-01-07',
            id: 'day',
            title: '离开杭州',
            items: [
              { time: '09:20–10:15', title: '回酒店取行李' },
              { choiceId: 'home', title: '回家' },
            ],
          },
          { id: 'budget', title: '费用', type: 'budget' },
        ],
      })
    }
    if (text !== '1 月 5 日到，住两晚，帮我安排住宿和行程。') throw new Error('未匹配到测试对话')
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
        {
          id: 'day',
          type: 'timeline',
          title: '抵达',
          date: '2027-01-05',
          items: [{ choiceId: 'hotel', time: '15:00', title: '入住' }],
        },
        { id: 'map', type: 'map', title: '活动地图', pointRefs: ['q1.1'] },
        { id: 'budget', title: '费用', type: 'budget' },
      ],
    })
  },
}
const browserAgent = createAgent({ model })
const worker = createWorker(store, {
  pollMs: 50,
  vault: config.vault,
  // Keep the January fixtures in the upcoming year, regardless of the host clock.
  run: (input) => browserAgent({ ...input, now: '2026-12-28T10:00:00+08:00' }),
  tools: [
    {
      name: 'travel_search_transport',
      inputSchema: { type: 'object' },
      description: '测试铁路和航班',
      async execute(args) {
        if (args.destination === '北京') {
          const common = { priceComplete: true, currency: 'CNY', provider: '测试票源' }
          return {
            ok: true,
            outboundTrains: [
              {
                ...common,
                id: 'rail',
                trainNumber: 'G100',
                seatClass: '二等座',
                origin: '上海虹桥',
                destination: '北京南',
                departureAt: '2027-01-05T07:00',
                arrivalAt: '2027-01-05T12:00',
                durationMinutes: 300,
                totalPrice: 520,
              },
            ],
            outboundFlights: [
              {
                ...common,
                id: 'air',
                flightNumber: 'MU1000',
                airline: '测试航空',
                origin: '浦东',
                destination: '大兴',
                departureAt: '2027-01-05T08:30',
                arrivalAt: '2027-01-05T10:55',
                durationMinutes: 145,
                totalPrice: 550,
              },
            ],
          }
        }
        return {
          ok: true,
          outboundTrains: [
            {
              trainNumber: 'T7330',
              departureAt: '2027-01-07T11:00',
              arrivalAt: '2027-01-07T12:00',
              totalPrice: 74,
            },
            {
              trainNumber: 'T7552',
              departureAt: '2027-01-07T07:16',
              arrivalAt: '2027-01-07T08:24',
              totalPrice: 78,
            },
          ].map((row) => ({
            ...row,
            id: row.trainNumber,
            origin: '杭州东',
            destination: '上海虹桥',
            priceComplete: true,
            currency: 'CNY',
            provider: '模拟铁路',
          })),
        }
      },
    },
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
            lat: 30 + index / 10,
            lng: 120 + index / 10,
            coordinateSystem: 'WGS-84',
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
