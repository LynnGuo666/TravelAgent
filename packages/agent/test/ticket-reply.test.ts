import { expect, it, vi } from 'vitest'
import { createAgent, type ChatModel } from '../src/index.js'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T04:00:00+08:00'
const query = { originCity: '上海', destination: '北京', startDate: '2027-01-05' }
const flights = ['HU7614', 'CZ8881', 'MF8562'].map((flightNumber, i) => ({
  flightNumber, airline: ['海南航空', '南航', '厦航'][i], currency: 'CNY', provider: '测试票源',
  priceComplete: true, totalPrice: [560, 550, 550][i],
  departureAt: query.startDate + ['T07:25', 'T09:15', 'T11:15'][i],
  arrivalAt: query.startDate + ['T09:50', 'T11:40', 'T13:40'][i],
}))
const choices = {
  id: 'out', type: 'choices', title: '去程', kind: 'transport',
  options: flights.map((f, i) => ({ id: f.flightNumber, ref: 'q1.' + (i + 1) })),
}
const draft = { title: '上海到北京', blocks: [choices, { id: 'cost', type: 'budget', title: '票价' }] }
const unreliable = '上航早班落地首都机场，南航和厦航落地大兴机场。前两班的价格已核实，另有报价因税费待核未计入。'
const comparison = '想早点到可以考虑早班机，晚点出发的选择更省钱。'

it('全部核价的班次卡片不按排序复述报价，模型收到纠错说明后复用同一批证据', async () => {
  const execute = vi.fn(async () => ({ outboundFlights: flights }))
  const tool = { name: 'travel_search_transport', description: '查交通', inputSchema: { type: 'object' }, execute }
  const call = (name: string, args: object) => ({
    content: '', calls: [{ id: 'test', name, arguments: JSON.stringify(args) }],
  })
  let turn = 0
  const model: ChatModel = {
    async complete(messages, tools) {
      if (++turn === 1) return call(tool.name, query)
      if (turn === 2) return call('publish_page', { ...draft, reply: unreliable })
      expect(tools.find(t => t.name === 'publish_page')?.parameters).toMatchObject({
        properties: { reply: { description: expect.stringMatching(/查票.*取舍.*航司.*核价/) } },
      })
      const { ok, reason } = JSON.parse(messages.at(-1)!.content)
      expect(ok).toBe(false)
      expect(reason).toMatch(/全部.*核价.*排序/)
      return call('publish_page', { ...draft, reply: comparison })
    },
  }
  const result = await createAgent({ model })({
    message: '上海飞北京，下午三点前落地的直飞航班有哪些？', now,
    tools: [tool], history: [], previous: null, preferences: {},
    signal: new AbortController().signal, onProgress: async () => {},
  })
  expect(execute).toHaveBeenCalledTimes(1)
  expect(result.reply).toBe(comparison)
  expect(result.page!.blocks[0]).toMatchObject({
    options: flights.map(f => ({ title: f.flightNumber, subtitle: f.airline, quote: { status: 'quoted' } })),
  })
})

it('只约束纯查票页里新写的按位置核价说法，保留时段比较和混合行程', () => {
  const book = new EvidenceBook()
  book.collect('travel_search_transport', query, { outboundFlights: flights })
  const summary = '第 2 班票价待核。'
  const data = { ...draft, reply: comparison, summary }
  expect(() => composePage(data, null, book, now)).toThrow(/核价/)
  const byTime = '早班机已核价，晚些出发更划算。'
  expect(composePage({ ...data, summary: byTime }, null, book, now).page!.summary).toBe(byTime)
  const schedule = { type: 'timeline', id: 'day', title: '抵达', items: [{ title: '开会' }] }
  const mixed = { ...data, blocks: [...draft.blocks, schedule] }
  expect(composePage(mixed, null, book, now).page!.blocks).toHaveLength(3)
})

it('保留报价不完整或无候选时的解释', () => {
  const book = new EvidenceBook()
  book.collect('travel_search_transport', query, {
    outboundFlights: flights.map((f, i) => ({ ...f, priceComplete: i !== 2 })),
  })
  const reply = '前两班的价格已核实，另有一班税费仍待确认。'
  expect(composePage({ ...draft, reply }, null, book, now).reply).toBe(reply)
  const text = { type: 'text', id: 'gap', title: '暂无报价', text: '未取得可核实的直飞报价。' }
  const gap = { ...draft, blocks: [text], reply: '未能核实票价，暂时无法比较。' }
  expect(composePage(gap, null, book, now).reply).toBe(gap.reply)
})
