import { expect, it, vi } from 'vitest'
import { createAgent, type ChatModel } from '../src/index.js'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T04:00:00+08:00'
const query = { originCity: '长春', destination: '北京', startDate: '2027-01-08' }
const flights = [
  ['CA1628', '12:40', '14:40'], ['CA1650', '16:00', '18:10'], ['CA9636', '20:00', '22:00'],
].map(([flightNumber, from, to]) => ({
  flightNumber, origin: '龙嘉', destination: '首都', provider: '测试', currency: 'CNY',
  departureAt: query.startDate + 'T' + from + ':00+08:00', arrivalAt: query.startDate + 'T' + to + ':00+08:00',
}))
const tool = 'travel_search_transport'
const wrong = '长春→北京有国航（CA1628 12:40 到首都、CA1650 16:00 到首都、CA9636 20:00 到首都）。'
const right = 'CA1628 12:40 起飞，CA1650 18:10 抵达，CA9636 22:00 到首都。'
const draft = (text: string) => ({
  reply: '已复查中转。', title: '长春飞成都', blocks: [{ type: 'text', title: '中转核查', id: 'via', text }],
})

it('被排除的中转没有卡片时，仍一次反馈三处错误，并允许模型用同次证据修正', async () => {
  const execute = vi.fn(async () => ({ outboundFlights: flights }))
  const call = (name: string, args: object) => ({
    content: '', calls: [{ id: 'test', name, arguments: JSON.stringify(args) }],
  })
  let turn = 0
  const model: ChatModel = {
    async complete(messages) {
      if (++turn === 1) return call(tool, query)
      if (turn === 2) return call('publish_page', draft(wrong))
      const { reason } = JSON.parse(messages.at(-1)!.content)
      expect(reason).toMatch(/CA1628 .*12:40 起飞.*14:40 到达.*CA1650 .*18:10 到达.*CA9636 .*22:00 到达/)
      return call('publish_page', draft(right))
    },
  }
  const result = await createAgent({ model })({
    message: '1 月 8 日长春飞成都，国航，经北京中转可以吗？', now, previous: null, history: [], preferences: {},
    tools: [{ name: tool, description: '查交通', inputSchema: { type: 'object' }, execute }],
    signal: new AbortController().signal, onProgress: async () => {},
  })
  expect(execute).toHaveBeenCalledTimes(1)
  expect(result.page?.blocks[0]).toMatchObject({ text: right })
})

it('沿用旧航班时只核对新增文案，保留当地时刻和跨日日期', () => {
  const book = new EvidenceBook()
  book.collect(tool, query, { outboundFlights: [{
    ...flights[0], flightNumber: 'CA8638', departureAt: '2027-01-08T22:20', arrivalAt: '2027-01-09T00:25',
  }] })
  const previous = composePage({ ...draft(right), blocks: [{
    id: 'out', title: '去程', type: 'choices', kind: 'transport', options: [{ ref: 'q1.1', id: 'late' }],
  }] }, null, book, now).page!
  const revise = (reply: string) => composePage({ reply, summary: '晚班' }, previous, new EvidenceBook(), now)
  expect(() => revise('ca 8638（0：25 起飞）')).toThrow(/2027-01-08 22:20 起飞.*2027-01-09 00:25 到达/)
  expect(revise('CA8638 22:20 到次日 00:25。').page?.summary).toBe('晚班')
})

it('不猜测时段、歧义班次、单段时刻或未经修改的历史正文', () => {
  const book = new EvidenceBook()
  book.collect(tool, query, { outboundFlights: [
    ...flights, { ...flights[1], departureAt: '2027-01-08T14:00', arrivalAt: '2027-01-08T16:00' },
    { ...flights[2], flightNumber: 'CA9999 · CA0001' },
  ] })
  const text = 'CA1628 12:40 到 14:40。CA1650 16:00 到首都。CA9999 20:00 落地。'
  expect(composePage(draft(text), null, book, now).page?.blocks[0]).toMatchObject({ text })
  const previous = composePage(draft(wrong), null, new EvidenceBook(), now).page!
  const edit = (summary: string) => composePage({ reply: '已补充', summary }, previous, book, now)
  expect(edit(right).page?.summary).toBe(right)
  expect(() => edit('CA1628 14:40 出发')).toThrow(/起飞和到达/)
})
