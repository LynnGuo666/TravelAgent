import { describe, expect, it } from 'vitest'
import { calculateBudget } from '@travel/domain'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T02:00:00+08:00'
const query = { originCity: '北京', destination: '上海', startDate: '2027-01-05' }
const fare = {
  departureAt: query.startDate + 'T08:00:00', provider: '测试', currency: 'CNY', priceComplete: true,
}
const train = {
  ...fare, trainNumber: 'G1', origin: '北京南', destination: '上海虹桥', totalPrice: 553, durationMinutes: 260,
  seatClass: '二等座', seatOptions: [{ name: '一等座', price: 930, available: true }],
}
const flight = {
  ...fare, flightNumber: 'MU1', origin: 'PEK', destination: 'SHA', totalPrice: 690, durationMinutes: 130,
}
function group(id: string, ...refs: string[]) {
  return { id, title: id, type: 'choices', kind: 'transport', options: refs.map((ref, i) => ({ id: 'o' + i, ref })) }
}
const page = { title: '京沪差旅', reply: '已查到可选班次' }

describe('交通凭据', () => {
  it('同车分段显示停站分钟，保留两处可选分票站，不把它们合并或标作换车', () => {
    const book = new EvidenceBook()
    const outboundTrains = ['济南西', '南京南'].map(station => ({
      ...train, trainNumber: 'G1 → G1', arrivalAt: '2027-01-05T15:10:00', stops: 1,
      transfer: { station, sameStation: true },
      trainSegments: [
        { trainNumber: 'G1', destination: station, arrivalAt: '2027-01-05T12:10:00' },
        { trainNumber: 'G1', origin: station, departureAt: '2027-01-05T12:12:00' },
      ],
    }))
    book.collect('travel_search_transport', query, { outboundTrains })
    const result = composePage({ ...page, blocks: [group('out', 'q1.1')] }, null, book, now)
    expect(result.page?.blocks[0]).toMatchObject({
      options: ['济南西', '南京南'].map(station => ({ tags: [station + '同车分段 · 停留 2 分钟'] })),
    })
    expect(book.review('q1', '南京南').items).toHaveLength(1)
    expect(book.snapshot()[0]?.sample[0]?.via).toEqual(['南京南同车分段 · 停留 2 分钟'])
  })

  it('按当地日期计算跨夜换站间隔，缺少时刻时仅取来源明确提供的分钟', () => {
    const book = new EvidenceBook()
    const cross = { ...train, stops: 1, trainNumber: 'G1 → G2', arrivalAt: '2027-01-06T08:00:00' }
    book.collect('travel_search_transport', query, { outboundTrains: [
      { ...cross, transfer: { station: '南京南', sameStation: false, sameTrain: false }, trainSegments: [
        { destination: '南京南', arrivalAt: '2027-01-05T23:50:00' },
        { origin: '南京', departureAt: '2027-01-06T01:05:00' },
      ] },
      { ...cross, transfer: { station: '蚌埠南', sameStation: true, waitTime: '01:10' } },
      { ...cross, transfer: { station: '滁州', sameStation: true, sameTrain: true, waitTime: '2分钟' } },
      { ...cross, transfer: { station: '南京南', waitTime: '30分钟' }, trainSegments: [
        { destination: '南京南', arrivalAt: '2027-01-06T01:05:00' },
        { origin: '南京南', departureAt: '2027-01-05T23:50:00' },
      ] },
    ] })
    expect(book.review('q1').items?.map(o => o.tags)).toEqual([
      ['南京南 → 南京换站 · 75 分钟'], ['蚌埠南换乘 · 70 分钟'], ['滁州同车分段 · 停留 2 分钟'], ['南京南换乘 · 时间待核'],
    ])
  })

  it('收尾摘要始终标明出发和到达，即使票源只提供一个时间', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, {
      outboundFlights: [flight, { ...flight, flightNumber: 'MU2', arrivalAt: '2027-01-05T10:10:00' }],
    })
    expect(book.snapshot()[0]?.sample.map(row => row.route)).toEqual(expect.arrayContaining([
      'PEK 出发 2027-01-05T08:00:00 SHA',
      'PEK 出发 2027-01-05T08:00:00 SHA 到达 2027-01-05T10:10:00',
    ]))
  })

  it('不把未查询的渠道列为失败来源，保留实际失败和点名但未配置的来源', () => {
    const book = new EvidenceBook()
    const output = {
      outboundFlights: [flight],
      providerStatus: {
        duffel: { configured: false }, rail12306: { configured: false },
        flyai: { configured: true, error: true }, tuniu: { configured: true, error: false },
      },
    }
    const args = { ...query, travelTypes: ['flight'] }
    const failed = { name: 'flyai', unavailable: true, failed: true }
    expect(book.collect('travel_search_transport', args, output)).toMatchObject({ sources: [failed] })
    expect(book.collect('travel_search_transport', { ...args, sources: ['duffel', 'flyai', 'tuniu'] }, output))
      .toMatchObject({ sources: [{ name: 'duffel', unavailable: true, failed: false }, failed] })
  })

  it('按去返程分组辨别方式，不从班号或自报类型推断，替代席别继承同一班次的耗时', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, {
      outboundTrains: [{ ...train, trainNumber: 'MU1', transportMode: 'flight' }],
      outboundFlights: [{ ...flight, flightNumber: 'G1', transportMode: 'train' }],
      returnTrains: [train], returnFlights: [flight],
    })
    const rail = { transportMode: 'train', durationMinutes: 260 }
    const air = { transportMode: 'flight', durationMinutes: 130 }
    expect(book.review('q1').items).toMatchObject([rail, air, rail, air])
    expect(book.snapshot().map(section => section.sample[0])).toMatchObject([rail, air, rail, air])
    const result = composePage({ ...page, blocks: [group('out', 'q1.1.s1', 'q1.2')] }, null, book, now)
    expect(result.page!.blocks[0]).toMatchObject({
      options: [{ ...rail, subtitle: '一等座', quote: { amount: 930 } }, air],
    })
  })

  it('忽略不可信的耗时，保留报价且不从当地时刻推算跨时区耗时', () => {
    const book = new EvidenceBook()
    const durations = [undefined, 0, -30, 90.5, '130', Infinity, Number.MAX_SAFE_INTEGER + 1]
    book.collect('travel_search_transport', query, {
      outboundFlights: durations.map(durationMinutes => ({
        ...flight, arrivalAt: query.startDate + 'T10:10:00', durationMinutes,
      })),
    })
    for (const i of durations.keys()) {
      const offer = book.get('q1.' + (i + 1))!.option
      expect(offer.quote?.amount).toBe(690)
      expect(offer.durationMinutes).toBeUndefined()
      expect(offer.tags).toBeUndefined()
    }
  })

  it('拒绝模型手填交通方式、城市对或耗时', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, { outboundTrains: [train] })
    for (const extra of [{ transportMode: 'flight' }, { transportLeg: query }, { durationMinutes: 1 }]) {
      const block = { ...group('out'), options: [{ id: 'a', ref: 'q1.1', ...extra }] }
      expect(() => composePage({ ...page, blocks: [block] }, null, book, now)).toThrow(/Unrecognized key/)
    }
  })
})

describe('差旅分段与计费', () => {
  it('即使旧网关返回多余班次，单程和指定交通方式也只暴露所查票种', () => {
    for (const mode of ['flight', 'train']) {
      const book = new EvidenceBook()
      const request = { ...query, oneWay: true, travelTypes: [mode] }
      book.collect('travel_search_transport', request, {
        outboundTrains: [train], outboundFlights: [flight], returnTrains: [train], returnFlights: [flight],
      })
      expect(book.review('q1').items).toMatchObject([{ transportMode: mode }])
      expect(book.get('q1.2')).toBeUndefined()
    }
  })

  it('跨查询、跨修订也识别同日同向的机票和火车票，仅选中项按人数计费', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, { outboundTrains: [train] })
    book.collect('travel_search_transport', { ...query, originCity: '北京市' }, { query, outboundFlights: [flight] })
    const rail = group('rail', 'q1.1.s1')
    const air = group('air', 'q2.1')
    expect(() => composePage({ ...page, blocks: [rail, air] }, null, book, now)).toThrow(/重复费用/)
    const previous = composePage({ ...page, travellers: 2, blocks: [rail] }, null, book, now).page!
    const revision = new EvidenceBook()
    revision.collect('travel_search_transport', query, { outboundFlights: [flight] })
    expect(() => composePage({ reply: page.reply, blocks: [group('air', 'q1.1')] }, previous, revision, now))
      .toThrow(/重复费用/)
    const merged = composePage({ reply: page.reply, blocks: [group('rail', 'q1.1.s1', 'q2.1')] }, previous, book, now).page!
    expect(calculateBudget(merged).items.map(i => i.total)).toEqual([1860])
    const switched = composePage({ reply: page.reply, selections: [{ blockId: 'rail', optionId: 'o1' }] },
      merged, new EvidenceBook(), now).page!
    expect(calculateBudget(switched).items.map(i => i.total)).toEqual([1380])
  })

  it('同日往返分开计费，反向单程与对应返程不能重复计费', () => {
    const book = new EvidenceBook()
    const back = { ...flight, origin: 'PVG', destination: 'PKX', departureAt: query.startDate + 'T19:00:00' }
    book.collect('travel_search_transport', { ...query, returnDate: query.startDate }, {
      outboundTrains: [train], returnFlights: [back],
    })
    book.collect('travel_search_transport', { ...query, originCity: '上海', destination: '北京', oneWay: true }, {
      outboundTrains: [{ ...train, origin: train.destination, destination: train.origin }],
    })
    const blocks = [group('out', 'q1.1'), group('back', 'q1.2')]
    const result = composePage({ ...page, blocks }, null, book, now).page!
    expect(calculateBudget(result).items.map(i => i.total)).toEqual([553, 690])
    expect(() => composePage({ ...page, blocks: [group('both', 'q1.1', 'q1.2')] }, null, book, now))
      .toThrow(/去程和返程/)
    expect(() => composePage({ ...page, blocks: [...blocks, group('again', 'q2.1')] }, null, book, now))
      .toThrow(/重复费用/)
    const timeline = { id: 'day', type: 'timeline', title: '当天', date: query.startDate,
      items: [{ title: '去程', choiceId: 'out' }] }
    const previous = composePage({ ...page, blocks: [blocks[0], timeline] }, null, book, now).page!
    expect(() => composePage({ ...page, blocks: [group('out', 'q1.2')] }, previous, book, now))
      .toThrow(/用途或方向/)
  })

  it('允许不同区段、不同出发日以及不能可靠确认同城对的查询分别成组', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, { outboundTrains: [train] })
    const other = { ...query, originCity: '上海', destination: '深圳' }
    book.collect('travel_search_transport', other, {
      outboundFlights: [{ ...flight, origin: 'SHA', destination: 'SZX' }],
    })
    book.collect('travel_search_transport', { ...query, startDate: '2027-01-08' }, {
      outboundFlights: [{ ...flight, departureAt: '2027-01-08T10:00:00' }],
    })
    const blocks = [group('a', 'q1.1'), group('b', 'q2.1'), group('c', 'q3.1')]
    expect(calculateBudget(composePage({ ...page, blocks }, null, book, now).page!).items).toHaveLength(3)
    for (const [args, echo] of [[{}, {}], [query, other], [{ ...query, destination: '北京' }, {}]] as const) {
      const uncertain = new EvidenceBook()
      uncertain.collect('travel_search_transport', args, { query: echo, outboundTrains: [train], outboundFlights: [flight] })
      expect(uncertain.get('q1.1')!.option.transportLeg).toBeUndefined()
      expect(() => composePage({ ...page, blocks: [group('a', 'q1.1'), group('b', 'q1.2')] }, null, uncertain, now))
        .not.toThrow()
    }
  })
})
