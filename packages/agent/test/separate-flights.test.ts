import { describe, expect, it } from 'vitest'
import { calculateBudget, type Option, type Quote } from '@travel/domain'
import { combineSeparateFlights } from '../src/separate-flights.js'

const date = '2027-01-08'
const clock = (time: string) => date + 'T' + time
const fare: Quote = {
  source: '甲', observedAt: '2026-12-28T05:01:00+08:00', evidenceId: 'fare-a',
  amount: 1190.1, basis: 'person', status: 'quoted', date, currency: 'CNY',
}
const first: Option = {
  id: 'a', title: 'CA1610', transportMode: 'flight', origin: '龙嘉', destination: '首都',
  departureAt: clock('10:00:00'), arrivalAt: clock('11:55:00'), quote: fare,
  transportLeg: { originCity: '长春', destinationCity: '北京' },
}
const second: Option = {
  id: 'b', title: 'CA1425', transportMode: 'flight', origin: '首都国际机场', destination: '双流',
  departureAt: clock('17:45:00'), arrivalAt: clock('20:45:00'),
  quote: { ...fare, source: '乙', amount: 2180.2, evidenceId: 'fare-b', observedAt: '2026-12-27T21:00:00Z' },
  transportLeg: { originCity: '北京', destinationCity: '成都' },
}
function budget(option: Option) {
  return calculateBudget({ title: '去成都', travellers: 2, blocks: [
    { type: 'choices', kind: 'transport', id: 'out', title: '去程', options: [option], selectedId: option.id },
  ] })
}

describe('分开出票', () => {
  it('同一机场两段合成同一个选择，保留原价依据，每人仅计一次', () => {
    const option = combineSeparateFlights(first, second)
    expect(option).toMatchObject({
      id: 'candidate', title: 'CA1610 · CA1425', separateTickets: true, transportMode: 'flight',
      origin: '龙嘉', destination: '双流', departureAt: first.departureAt, arrivalAt: second.arrivalAt,
      transportLeg: { originCity: '长春', destinationCity: '成都' },
      flightSegments: [
        { flightNumber: 'CA1610', arrivalAt: first.arrivalAt, destination: '首都', quote: first.quote },
        { flightNumber: 'CA1425', departureAt: second.departureAt, origin: '首都国际机场', quote: second.quote },
      ],
      quote: { amount: 3370.3, currency: 'CNY', status: 'quoted', basis: 'person', date,
        source: '甲 + 乙', observedAt: second.quote?.observedAt, note: expect.stringContaining('无联程保障') },
    })
    expect(option.durationMinutes).toBeUndefined()
    expect(combineSeparateFlights({ ...first, durationMinutes: 115 },
      { ...second, durationMinutes: 180 }).durationMinutes).toBe(115 + 350 + 180)
    expect(budget(option).totals).toEqual([{ currency: 'CNY', quoted: 6740.6, estimated: 0 }])
  })

  it('按第一段落地到第二段起飞的间隔筛选，刚好两小时可列，不足则拒绝', () => {
    const later = { ...first, title: 'CA1628', departureAt: clock('12:40:00'), arrivalAt: clock('14:40:00') }
    expect(combineSeparateFlights(later, { ...second, departureAt: clock('16:40:00+08:00') }).separateTickets).toBe(true)
    expect(() => combineSeparateFlights(later, { ...second, departureAt: clock('16:39:59') })).toThrow('两小时')
    expect(() => combineSeparateFlights(later, { ...second, departureAt: clock('14:00:00') })).toThrow('两小时')
  })

  it('拒绝跨机场、只写城市、换城市、环线和起降时序不明的组合', () => {
    for (const name of ['大兴', '首都东机场', '北京', '机场', '待定']) {
      expect(() => combineSeparateFlights(first, { ...second, origin: name })).toThrow('机场')
    }
    expect(() => combineSeparateFlights({ ...first, destination: '北京' }, { ...second, origin: '北京' })).toThrow('机场')
    expect(() => combineSeparateFlights({ ...first, origin: '长春' }, second)).toThrow('机场')
    for (const change of [
      { transportLeg: { originCity: '天津', destinationCity: '成都' } },
      { transportLeg: { originCity: '北京', destinationCity: '长春' } },
      { transportLeg: undefined }, { arrivalAt: '2027-01-09T00:10:00' },
      { arrivalAt: clock('17:44:00') }, { departureAt: clock('16:00:00-07:00') },
      { arrivalAt: clock('25:00:00') }, { quote: undefined },
    ]) expect(() => combineSeparateFlights(first, { ...second, ...change })).toThrow()
  })

  it('只连接直飞，不能将列车、经停或已有中转再次组合', () => {
    const multi = combineSeparateFlights(first, second)
    for (const change of [
      { title: 'CA1610 · CA1425' }, { transportMode: 'train' as const },
      { tags: ['经停或换乘 1 次'] }, { flightSegments: multi.flightSegments }, { separateTickets: true },
    ]) expect(() => combineSeparateFlights({ ...first, ...change }, second)).toThrow('直飞')
  })

  it('两段不能同口径相加时，不拿某一段的金额充当全程或计入预算', () => {
    const changes: Partial<Quote>[] = [
      { currency: 'USD' }, { amount: null }, { basis: 'group' }, { date: '2027-01-07' },
      { status: 'unverified' }, { status: 'starting' }, { date: undefined },
    ]
    for (const change of changes) {
      const quote = { ...fare, ...change }
      const option = combineSeparateFlights({ ...first, quote }, second)
      expect(option.quote).toMatchObject({ amount: null, status: 'unverified' })
      expect(option.flightSegments?.[0].quote).toEqual(quote)
      expect(budget(option)).toMatchObject({ missing: ['去程'], totals: [] })
    }
  })
})
