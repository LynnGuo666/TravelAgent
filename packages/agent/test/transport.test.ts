import { describe, expect, it } from 'vitest'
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

  it('拒绝模型手填交通方式或耗时', () => {
    const book = new EvidenceBook()
    book.collect('travel_search_transport', query, { outboundTrains: [train] })
    for (const extra of [{ transportMode: 'flight' }, { durationMinutes: 1 }]) {
      const block = { ...group('out'), options: [{ id: 'a', ref: 'q1.1', ...extra }] }
      expect(() => composePage({ ...page, blocks: [block] }, null, book, now)).toThrow(/Unrecognized key/)
    }
  })
})
