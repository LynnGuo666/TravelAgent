import { describe, expect, it } from 'vitest'
import { calculateBudget, type Page } from '@travel/domain'
import { internalTools } from '../src/context.js'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T02:00:00+08:00'
const dates = { startDate: '2027-01-05', endDate: '2027-01-07' }
const meta = { ...dates, title: '西湖住宿', destination: '杭州', travellers: 1 }
const stay = {
  id: 'stay', type: 'choices', kind: 'stay', title: '住宿',
  options: [{ id: 'sofitel', ref: 'q1.1' }, { id: 'wyndham', ref: 'q1.2' }],
}
const checklist = {
  id: 'prepare', type: 'checklist', title: '行前确认', items: [
    { id: 'first', text: '确认证件', checked: true },
    { id: 'second', text: '带雨伞', checked: false },
  ],
}
function available(book: EvidenceBook, checkInDate: string, stayNights = 2) {
  book.collect('travel_search_stays', { city: '杭州', checkInDate, stayNights }, {
    queriedAt: now, hotels: [1174, 1198].map((totalPrice, i) => ({
      id: String(i), provider: '道旅', name: i === 0 ? '索菲特' : '温德姆', priceComplete: true,
      stayNights, totalPrice, nightlyPrice: totalPrice / stayNights, currency: 'CNY',
    })),
  })
}

function compose(patch: Record<string, unknown>, old: Page | null = null, book = new EvidenceBook()) {
  return composePage({ ...patch, reply: '已更新' }, old, book, now).page!
}

function initial() {
  const book = new EvidenceBook()
  available(book, dates.startDate)
  return compose({ ...meta, blocks: [stay, checklist] }, null, book)
}

describe('日期、房价与行程增量更新', () => {
  it('模型获取北京时间的查询日期，报价仍保留同一 UTC 时刻与当地入住日', () => {
    const book = new EvidenceBook()
    const iso = '2026-12-27T18:30:00.000Z'
    const report = book.collect('travel_search_stays', { checkInDate: dates.startDate, stayNights: 2 }, {
      queriedAt: iso, hotels: [{ name: '西湖客栈', id: 'a', provider: '道旅', currency: 'CNY', totalPrice: 217, priceComplete: true }],
    })
    expect(report).toMatchObject({ observedAt: '2026-12-28T02:30:00.000+08:00' })
    expect(book.get('q1.1')?.option.quote).toMatchObject({ observedAt: iso, date: dates.startDate })
  })

  it('模型没有计费倍数字段，兼容旧版提交时清除 quantity，单人两晚总价仅计一次', () => {
    expect(JSON.stringify(internalTools.find(t => t.name === 'publish_page')!.parameters)).not.toContain('quantity')
    const book = new EvidenceBook()
    available(book, dates.startDate)
    const page = compose({ ...meta, blocks: [{ ...stay, quantity: 2 }] }, null, book)
    expect(page.blocks[0]).not.toHaveProperty('quantity')
    expect(calculateBudget(page).items[0]).toMatchObject({
      quantity: 1, total: 1174, quote: { amount: 1174, nights: 2, note: expect.stringContaining('多间房合计待核实') },
    })
    const switched = compose({ travellers: 3, selections: [{ blockId: stay.id, optionId: 'wyndham' }] }, page)
    expect(calculateBudget(switched).items[0]).toMatchObject({ quantity: 1, total: 1198 })
  })

  it('局部更新清理旧版住宿、按晚及整组倍数，其他内容不变', () => {
    const previous = initial()
    for (const basis of ['stay', 'night', 'group'] as const) {
      const old = structuredClone(previous)
      const group = old.blocks[0]!
      if (group.type !== 'choices') throw new Error('fixture')
      group.quantity = 4
      group.options[0]!.quote!.basis = basis
      const page = compose({ title: '湖滨住宿' }, old)
      expect(page.blocks[0]).not.toHaveProperty('quantity')
      expect(old.blocks[0]).toHaveProperty('quantity', 4)
      expect(page.blocks[1]).toEqual(previous.blocks[1])
    }
  })

  it('加住、提前返程、改期和改城市均不能沿用旧酒店报价', () => {
    const previous = initial()
    for (const patch of [
      { endDate: '2027-01-08' }, { endDate: '2027-01-06' }, { startDate: '2027-01-04' },
      { startDate: '2027-01-09', endDate: '2027-01-11' }, { destination: '南京' },
    ]) expect(() => compose(patch, previous)).toThrow(/stay/)
    const next = compose({ destination: '南京', removeBlockIds: [stay.id] }, previous)
    expect(calculateBudget(next).totals).toEqual([])
    expect(next.blocks).toEqual([previous.blocks[1]])
  })

  it('改期后使用按新日期查询的替换块，不追加旧块，保持原清单及用户操作', () => {
    const previous = initial()
    const book = new EvidenceBook()
    const updated = { startDate: '2027-01-09', endDate: '2027-01-11' }
    available(book, updated.startDate)
    const page = compose({ ...updated, blocks: [stay] }, previous, book)
    expect(page.blocks.map(b => b.id)).toEqual(['stay', 'prepare'])
    expect(calculateBudget(page).items[0]!.quote.date).toBe(updated.startDate)
    expect(page.blocks[1]).toEqual(previous.blocks[1])
    const change = compose({ blocks: [{ ...checklist, items: [
      { ...checklist.items[0], checked: false }, { id: 'new', text: '确认退房时间' },
    ] }] }, page)
    expect(change.blocks[1]).toMatchObject({
      items: [{ id: 'first', checked: true }, { id: 'second', checked: false }, { id: 'new', checked: false }],
    })
    const removed = compose({ blocks: [{ ...checklist, removeItemIds: ['new'] }] }, change)
    expect(removed.blocks[1]).toEqual(previous.blocks[1])
  })

  it('阻止住宿日期重叠和用不同块 id 重复追加同一晚的住宿，允许退房日换酒店', () => {
    const previous = initial()
    const copy = { ...stay, id: 'again' }
    const book = new EvidenceBook()
    available(book, dates.startDate)
    expect(() => compose({ blocks: [copy] }, previous, book)).toThrow(/重复费用/)
    available(book, '2027-01-06', 1)
    expect(() => compose({ blocks: [{ ...copy, options: [{ id: 'a', ref: 'q2.1' }] }] }, previous, book)).toThrow(/重复费用/)
    available(book, dates.endDate, 1)
    const following = { ...copy, options: [{ id: 'a', ref: 'q3.1' }] }
    expect(() => compose({ blocks: [following] }, previous, book)).toThrow(/退房时间/)
    const next = compose({ endDate: '2027-01-08', blocks: [stay, following] }, previous, book)
    expect(calculateBudget(next).items).toHaveLength(2)
  })

  it('同日同区间交通应合并为备选，往返可分开；局部改返程不清空已选去程', () => {
    const book = new EvidenceBook()
    const line = { id: '1', provider: '12306', origin: '上海', destination: '杭州', priceComplete: true,
      trainNumber: 'G1', totalPrice: 70, currency: 'CNY', departureAt: dates.startDate + 'T08:00:00' }
    book.collect('travel_search_transport', dates, {
      outboundTrains: [line, { ...line, trainNumber: 'G2', departureAt: dates.startDate + 'T09:00:00' }],
      returnTrains: [{ ...line, origin: '杭州', destination: '上海', trainNumber: 'G3' }],
    })
    const outbound = { ...stay, kind: 'transport', title: '去程', id: 'out', options: [{ id: 'a', ref: 'q1.1' }] }
    const duplicate = { ...outbound, id: 'other', options: [{ id: 'b', ref: 'q1.2' }] }
    const inbound = { ...outbound, id: 'back', options: [{ id: 'c', ref: 'q1.3' }] }
    const before = compose({ ...meta, blocks: [outbound, inbound] }, null, book)
    expect(() => compose({ blocks: [duplicate] }, before, book)).toThrow(/重复费用/)
    const after = compose({ endDate: '2027-01-08', removeBlockIds: ['back'] }, before, book)
    expect(after.blocks).toEqual([before.blocks[0]])
  })

  it('单日查票后加住两晚，保留有城市方向和日期依据的原去程，但不沿用同日返程', () => {
    const day = dates.startDate
    const book = new EvidenceBook()
    const line = { provider: '12306', priceComplete: true, totalPrice: 70, currency: 'CNY' }
    book.collect('travel_search_transport', {
      originCity: '上海', destination: '杭州市', startDate: day, returnDate: day,
    }, {
      outboundTrains: ['08', '09'].map((hour, i) => ({
        ...line, trainNumber: 'G' + (i + 1), departureAt: day + 'T' + hour + ':00:00',
      })),
      returnTrains: [{ ...line, trainNumber: 'G3', departureAt: day + 'T18:00:00' }],
    })
    const out = { id: 'out', type: 'choices', kind: 'transport', title: '去程', selectedId: 'b',
      options: [{ id: 'a', ref: 'q1.1' }, { id: 'b', ref: 'q1.2' }] }
    const back = { ...out, id: 'back', title: '返程', options: [{ id: 'b', ref: 'q1.3' }] }
    const first = { ...meta, endDate: day, blocks: [out] }
    const previous = compose(first, null, book)
    const hotels = new EvidenceBook()
    available(hotels, day)
    const extend = { endDate: dates.endDate, blocks: [stay] }
    const next = compose(extend, previous, hotels)
    expect(next.blocks[0]).toEqual(previous.blocks[0])
    expect(calculateBudget(next).items.map(item => item.total)).toEqual([70, 1174])

    const roundTrip = compose({ ...first, blocks: [out, back] }, null, book)
    expect(() => compose(extend, roundTrip, hotels)).toThrow(/旧块 back$/)
    expect(compose({ ...extend, removeBlockIds: ['back'] }, roundTrip, hotels)).toEqual(next)
    expect(() => compose({ ...extend, startDate: '2027-01-04' }, previous, hotels)).toThrow(/out/)
    expect(() => compose(extend, { ...previous, destination: '上海' }, hotels)).toThrow(/out/)
    const unnamed = { ...previous, destination: undefined }
    expect(() => compose(extend, unnamed, hotels)).toThrow(/out/)
    expect(compose({ ...extend, destination: '杭州' }, unnamed, hotels)).toEqual(next)

    const legacy = structuredClone(previous)
    const group = legacy.blocks[0]!
    if (group.type !== 'choices') throw new Error('fixture')
    delete group.options[0]!.transportLeg
    expect(() => compose(extend, legacy, hotels)).toThrow(/out/)
  })
})
