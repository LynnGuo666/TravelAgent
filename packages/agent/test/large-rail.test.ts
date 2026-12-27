import { describe, expect, it } from 'vitest'
import { calculateBudget, validatePage, type Page } from '@travel/domain'
import { EvidenceBook } from '../src/evidence.js'
import { createAgent } from '../src/index.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T05:00:00+08:00'
const query = { originCity: '上海', destination: '杭州', startDate: '2027-01-05', oneWay: true, travelTypes: ['train'] }
const time = (minutes: number) => new Date(Date.UTC(2027, 0, 5, 5, minutes)).toISOString().slice(0, 19)
const outboundTrains = Array.from({ length: 360 }, (_, i) => {
  const firstOnly = i % 10 === 1
  const firstAvailable = i % 10 !== 2
  const trainNumber = 'G' + (1000 + i)
  return {
    id: trainNumber, trainNumber, origin: '上海虹桥', destination: '杭州东', provider: '铁路12306',
    trainCategory: '高速动车组', currency: 'CNY', priceComplete: true, durationMinutes: 52,
    departureAt: time(i * 3), arrivalAt: time(i * 3 + 52), stops: 0,
    seatClass: firstOnly ? '一等座' : '二等座', totalPrice: firstOnly ? 125 : 75, seatAvailability: '有',
    seatOptions: [
      { name: '二等座', available: !firstOnly, price: 75, availability: firstOnly ? '无' : '有' },
      { name: '一等座', available: firstAvailable, price: 125, availability: firstAvailable ? '有' : '无' },
      { name: '商务座', available: true, price: 240, availability: '3', count: 3 },
    ],
  }
})
const group = { id: 'out', title: '去程', type: 'choices', kind: 'transport',
  options: [{ id: 'pick', ref: 'q1.1', recommended: true }] }
const draft = { title: '上海到杭州', reply: '已列出可选车次', travellers: 2, blocks: [group] }
function search() {
  const book = new EvidenceBook()
  const result = book.collect('travel_search_transport', query, { queriedAt: now, outboundTrains })
  return { book, result }
}

function choices(page: Page | null) {
  const block = page?.blocks[0]
  if (block?.type !== 'choices') throw new Error('缺少交通组')
  return block
}

describe('大客流线路', () => {
  it('保存 360 班而只给模型十二个样本，后续能搜索并改选末班', async () => {
    const { book, result } = search()
    expect(result).toMatchObject({ count: 360, groups: [{ sample: { length: 12 } }] })
    expect(book.review('q1', '', 348).items?.at(-1)?.title).toBe('G1359')
    expect(book.review('q1', 'G1359').items).toHaveLength(1)
    const saved = validatePage(JSON.parse(JSON.stringify(composePage(draft, null, book, now).page)))
    const options = choices(saved).options
    expect(new Set(options.map(o => o.title)).size).toBe(360)
    expect(options).toHaveLength(360)
    expect(options[1]?.quote?.amount).toBe(125)
    const last = options.at(-1)!
    let step = 0
    const agent = createAgent({ model: { async complete(messages) {
      const call = (name: string, args: object) => ({
        content: '', calls: [{ id: 'step' + step, name, arguments: JSON.stringify(args) }],
      })
      const state = JSON.parse(messages[1]!.content.split('\n').at(-1)!)
      expect(state.currentPage.blocks[0]).toMatchObject({ count: 360, options: { length: 12 } })
      if (step++ === 0) return call('read_block', { blockId: 'out', offset: 348 })
      const data = JSON.parse(messages.at(-1)!.content)
      if (step === 2) {
        expect(data.count).toBe(360)
        expect(data.options).toHaveLength(12)
        expect(data.options.at(-1).id).toBe(last.id)
        return call('read_block', { blockId: 'out', keyword: 'g1359' })
      }
      expect(data).toMatchObject({ count: 1, options: [{ id: last.id }] })
      return call('publish_page', { reply: '已改选末班', selections: [{ blockId: 'out', optionId: last.id }] })
    } } })
    const revision = await agent({ message: '改选 G1359', previous: saved, history: [], preferences: {}, tools: [],
      now, signal: AbortSignal.timeout(5000), onProgress: async () => {} })
    expect(choices(revision.page).selectedId).toBe(last.id)
    expect(choices(revision.page).options).toHaveLength(360)
    expect(calculateBudget(revision.page!).items[0]?.total).toBe(150)
  })

  it('按席别补全可售班次，覆盖默认票和其他席别，拒绝错配报价', () => {
    const { book } = search()
    const fares = (ref: string, seatClass?: string) => choices(composePage({ ...draft,
      blocks: [{ ...group, seatClass, options: [{ id: 'pick', ref }] }] }, null, book, now).page).options
    for (const options of [fares('q1.1.s1'), fares('q1.2', '一等座')]) {
      expect(options).toHaveLength(324)
      expect(options.every(o => o.subtitle?.startsWith('一等座') && o.quote?.amount === 125)).toBe(true)
      expect(options.some(o => o.title === 'G1002')).toBe(false)
      expect(options.some(o => o.title === 'G1359')).toBe(true)
    }
    const second = fares('q1.1', '二等座')
    expect(second).toHaveLength(324)
    expect(second.every(o => o.quote?.amount === 75)).toBe(true)
    expect(() => fares('q1.1', '一等座')).toThrow(/席别/)
  })
})
