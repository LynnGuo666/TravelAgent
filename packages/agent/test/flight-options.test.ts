import { describe, expect, it } from 'vitest'
import { calculateBudget } from '@travel/domain'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T04:55:00+08:00'
const day = '2027-01-08'
const time = (clock: string) => day + 'T' + clock + ':00'
const flight = (flightNumber: string, origin: string, destination: string, start: string, end: string, totalPrice: number) => ({
  id: flightNumber, flightNumber, origin, destination, departureAt: time(start), arrivalAt: time(end), stops: 0,
  provider: '途牛', priceComplete: true, totalPrice, currency: 'CNY', airline: '国航',
  flightSegments: [{
    flightNumber, marketingCarrier: '国航', departureAt: time(start), arrivalAt: time(end),
    departureAirport: origin, arrivalAirport: destination, departureTerminal: 'T3', arrivalTerminal: 'T3',
  }],
})
const first = flight('CA1654', '龙嘉', '首都', '08:00', '09:55', 1590)
const second = flight('CA4196', '首都', '天府', '12:30', '15:30', 860)
const nonstop = flight('CA2714', '龙嘉', '天府', '13:10', '17:40', 1620)
const search = (book: EvidenceBook, originCity: string, destination: string, ...outboundFlights: unknown[]) =>
  book.collect('travel_search_transport', { originCity, destination, startDate: day }, { outboundFlights, queriedAt: now })
const options = [{ id: 'direct', ref: 'q1.1' }, { id: 'via', separateRefs: ['q2.1', 'q3.1'] }]
const group = { id: 'out', title: '去程', type: 'choices', kind: 'transport', options, selectedId: 'via' }
const draft = { title: '国航到成都', reply: '可以比较直飞和中转。', blocks: [group] }

describe('可比较的多段机票', () => {
  it('只标一班推荐时仍展示样本外所有匹配项，重复报价合并后保留选中项，明确限量才截短', () => {
    const book = new EvidenceBook()
    const candidates = Array.from({ length: 18 }, (_, i) => ({ ...nonstop, flightNumber: 'CA' + (2700 + i),
      flightSegments: [{ ...nonstop.flightSegments[0], flightNumber: 'CA' + (2700 + i) }] }))
    const result = search(book, '长春', '成都', ...candidates, { ...candidates[0], provider: '飞猪', totalPrice: 900, priceComplete: false })
    expect(result).toMatchObject({ groups: [{ distinctFlights: 18, count: 19 }] })
    expect(book.review('q1').items).toHaveLength(12)
    const ranked = { ...group, selectedId: 'pick', options: [{ id: 'pick', ref: 'q1.19', recommended: true }] }
    const page = composePage({ ...draft, blocks: [ranked] }, null, book, now).page!
    const choice = page.blocks[0]!
    if (choice.type !== 'choices') throw new Error('缺少交通列表')
    expect(choice.options).toHaveLength(18)
    expect(choice.options.filter(o => o.recommended)).toHaveLength(1)
    expect(choice.options[0]).toMatchObject({ title: 'CA2700', recommended: true, quote: { amount: 1620, status: 'quoted' } })
    const selected = choice.options[16]!
    const picked = composePage({ reply: '改选', selections: [{ blockId: group.id, optionId: selected.id }] }, page, book, now).page!
    const changed = { ...group, selectedId: undefined, options: [{ id: 'other', ref: 'q1.2' }] }
    const refreshed = composePage({ ...draft, blocks: [changed] }, picked, book, now).page!
    expect(refreshed.blocks[0]).toMatchObject({ selectedId: selected.id })
    const limited = composePage({ ...draft, blocks: [{ ...changed, selectionOnly: true }] }, picked, book, now).page!
    expect(limited.blocks[0]).toMatchObject({ selectedId: 'other', options: [{ title: 'CA2701' }] })
    expect(limited.blocks[0]).not.toHaveProperty('selectionOnly')
  })

  it('允许中转时按同日实际航段补齐经北京的组合，仅使用同航司、同机场且能按时到达的航班', () => {
    const book = new EvidenceBook()
    function collect(originCity: string, destination: string, args: object, ...outboundFlights: unknown[]) {
      return book.collect('travel_search_transport', { originCity, destination, startDate: day, airlineCode: 'CA', ...args },
        { outboundFlights, queriedAt: now })
    }
    collect('长春', '成都', { flightMode: 'both', arriveBy: '21:30' }, nonstop)
    collect('长春', '北京', { airlineCode: 'ca' }, first,
      flight('CA1628', '龙嘉', '首都', '12:40', '14:40', 1240),
      flight('CZ1001', '龙嘉', '首都', '09:00', '11:00', 700),
      flight('CA1002', '龙嘉', '大兴', '09:00', '11:00', 680))
    collect('北京', '成都', {}, second, flight('CA4104', '首都', '双流', '18:30', '21:30', 2340),
      flight('CA4106', '首都', '双流', '20:30', '23:25', 2340))
    const page = composePage({ ...draft, blocks: [{ ...group, selectedId: 'direct', options: [options[0]] }] }, null, book, now).page!
    const choice = page.blocks[0]!
    if (choice.type !== 'choices') throw new Error('缺少交通列表')
    expect(choice.options.map(o => o.title)).toEqual(['CA2714', 'CA1654 · CA4196', 'CA1654 · CA4104', 'CA1628 · CA4104'])
    expect(choice.options.map(o => o.quote?.amount)).toEqual([1620, 2450, 3930, 3580])
  })

  it('跨天、其他航司和换航司的后段不会从旧网关混入指定条件的全量结果', () => {
    const book = new EvidenceBook()
    const later = flight('CA2722', '龙嘉', '天府', '20:15', '00:35', 1250)
    const wrongCarrier = flight('MU1000', '首都', '天府', '12:30', '15:30', 980)
    const otherDay = '2027-01-09T00:35:00'
    const result = book.collect('travel_search_transport', {
      originCity: '长春', destination: '成都', startDate: day, airlineCode: 'CA', flightMode: 'both', arriveBy: '23:59',
    }, { outboundFlights: [nonstop, { ...later, arrivalAt: otherDay, flightSegments: [{ ...later.flightSegments[0], arrivalAt: otherDay }] },
      { ...first, destination: '天府', arrivalAt: wrongCarrier.arrivalAt, stops: 1, flightSegments: [...first.flightSegments, ...wrongCarrier.flightSegments] },
      flight('MU1001', '龙嘉', '天府', '12:15', '16:30', 880)] })
    expect(result).toMatchObject({ count: 1 })
    expect(book.get('q1.2')).toBeUndefined()
  })

  it('枢纽分段查询未指定航司时沿用总路线的限制，不把途中单段列为到达终点的备选', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', {
      originCity: '长春', destination: '成都', startDate: day, airlineCode: 'CA', flightMode: 'both', arriveBy: '21:30',
    }, { outboundFlights: [nonstop] })
    search(book, '长春', '北京', first, flight('MU2222', '龙嘉', '首都', '08:10', '10:10', 740))
    search(book, '北京', '成都', second, flight('CA4104', '首都', '双流', '18:30', '21:30', 2340),
      flight('CZ4444', '首都', '双流', '15:10', '18:15', 630), flight('CA4106', '首都', '双流', '20:30', '23:25', 2340))
    const page = composePage(draft, null, book, now).page!
    const choice = page.blocks[0]!
    if (choice.type !== 'choices') throw new Error('缺少交通列表')
    expect(choice.options.map(o => o.title)).toEqual(['CA2714', 'CA1654 · CA4196', 'CA1654 · CA4104'])
    const includeLeg = { ...group, options: [...options, { id: 'leg', ref: 'q2.1' }] }
    expect(() => composePage({ ...draft, blocks: [includeLeg] }, null, book, now)).toThrow(/中转航段/)
    const mixed = { ...group, options: [options[0], { id: 'via', separateRefs: ['q2.2', 'q3.1'] }] }
    expect(() => composePage({ ...draft, blocks: [mixed] }, null, book, now)).toThrow(/航司/)
  })

  it('首批优先不同航班的完整价，同时保留跨来源检索和中转机场证据', () => {
    const book = new EvidenceBook()
    const direct = flight('CA4336', '宝安', '双流', '21:00', '23:45', 850)
    const a = flight('CA3639', '宝安', '运城', '08:50', '11:30', 0)
    const b = flight('CA2702', '运城', '天府', '14:55', '17:00', 0)
    const via = { ...a, destination: b.destination, arrivalAt: b.arrivalAt, priceComplete: false, stops: 1,
      totalPrice: null, provider: '飞猪', flightSegments: [...a.flightSegments, ...b.flightSegments] }
    const result = search(book, '深圳', '成都',
      { ...direct, provider: '飞猪', priceComplete: false, totalPrice: 650 }, direct, via)
    expect(result).toMatchObject({ count: 3, groups: [{ distinctFlights: 2, sample: [
      { ref: 'q1.2', title: 'CA4336', status: 'quoted', amount: 850 },
      { ref: 'q1.3', title: 'CA3639 · CA2702', status: 'unverified' },
    ] }] })
    expect(book.review('q1', 'CA4336').count).toBe(2)
    expect(book.review('q1', '运城').count).toBe(1)
    expect(book.snapshot()[0]?.sample[1]?.via).toEqual(['运城'])
    const single = { ...group, options: [{ id: 'via', ref: 'q1.3' }] }
    const page = composePage({ ...draft, blocks: [single] }, null, book, now).page!
    expect(page.blocks[0]).toMatchObject({ options: [{ flightSegments: [
      { flightNumber: 'CA3639', destination: '运城', arrivalAt: time('11:30') },
      { flightNumber: 'CA2702', origin: '运城', departureAt: time('14:55') },
    ] }, { title: 'CA4336', quote: { status: 'quoted', amount: 850 } }] })
    expect(calculateBudget(page).totals).toEqual([])
  })

  it('同一组选中两段独立出票只合计一次，保留真实航站楼与机场，改选后按直飞价计算', () => {
    const book = new EvidenceBook()
    search(book, '长春', '成都', nonstop)
    search(book, '长春', '北京', first)
    search(book, '北京', '成都', second)
    const page = composePage(draft, null, book, now).page!
    expect(page.blocks[0]).toMatchObject({ options: [{ title: 'CA2714' }, {
      separateTickets: true, departureAt: time('08:00'), arrivalAt: time('15:30'),
      flightSegments: [{ arrivalTerminal: 'T3', quote: { amount: 1590 } }, { departureTerminal: 'T3', quote: { amount: 860 } }],
    }] })
    expect(calculateBudget(page).items.map(i => i.total)).toEqual([2450])
    const revised = composePage({ reply: '改为直飞', selections: [{ blockId: 'out', optionId: 'direct' }] }, page, book, now)
    expect(calculateBudget(revised.page!).items.map(i => i.total)).toEqual([1620])
    const extra = { ...group, id: 'leg', options: [{ id: 'via', ref: 'q2.1' }] }
    expect(() => composePage({ ...draft, blocks: [group, extra] }, null, book, now)).toThrow('重复费用')
  })

  it('拒绝混用、虚构、时刻冲突和缺少航段明细的分开出票引用', () => {
    const book = new EvidenceBook()
    search(book, '长春', '成都', nonstop)
    search(book, '长春', '北京', first, { ...first, flightSegments: [] })
    search(book, '北京', '成都', { ...second, departureAt: time('10:30'),
      flightSegments: second.flightSegments.map(s => ({ ...s, departureAt: time('10:30') })) })
    const publish = (extra: object) => composePage({ ...draft, blocks: [
      { ...group, options: [{ ...options[1], ...extra }] },
    ] }, null, book, now)
    expect(() => publish({ ref: 'q1.1' })).toThrow(/同时/)
    expect(() => publish({ separateRefs: ['q2.2', 'q3.1'] })).toThrow(/直飞 ref/)
    expect(() => publish({ separateRefs: ['q2.1', 'q7.1'] })).toThrow(/直飞 ref/)
    expect(() => publish({})).toThrow(/两小时/)
  })
})
