import { describe, expect, it } from 'vitest'
import { calculateBudget } from '@travel/domain'
import { convertLegacyTrip } from '../src/index.js'
import { fixture } from './fixture.js'

function convert(offer: Record<string, unknown>) {
  const { page } = convertLegacyTrip({
    ...fixture, decisions: [], hotels: [],
    segments: [{ ...fixture.segments[0], offers: [{ id: 'B', ...offer }] }],
  })
  const group = page.blocks.find(block => block.type === 'choices')!
  expect(group.selectedId).toBe('B')
  expect(calculateBudget(page).totals).toEqual([])
  return group.options[0]
}

const flight = {
  mode: 'flight', title: '9C1234 · 9C5678', duration_min: 1745, duration_text: '29 时 5 分',
  origin: '甲机场', destination: '乙机场', dep_at: '2027-06-13T19:10:00', arr_at: '2027-06-15T00:15:00',
  stops: 1, tags: ['经停 1 次', '经济舱'], total_price: 200, seat_class: '经济舱',
  stopovers: [{ airport: '丙机场', arrive_at: '2027-06-13T21:45:00', depart_at: '2027-06-14T21:55:00', wait_min: 1450 }],
}

describe('旧行程的交通细节', () => {
  it('完整恢复相隔一天的航段及当地时间，报价仍然待核', () => {
    const option = convert(flight)
    expect(option).toMatchObject({
      id: 'B', title: flight.title, subtitle: '经济舱', transportMode: 'flight', durationMinutes: 1745,
      tags: ['经济舱'], quote: { status: 'unverified', amount: 200 },
      flightSegments: [
        { flightNumber: '9C1234', origin: '甲机场', destination: '丙机场',
          departureAt: flight.dep_at, arrivalAt: '2027-06-13T21:45:00' },
        { flightNumber: '9C5678', origin: '丙机场', destination: '乙机场',
          departureAt: '2027-06-14T21:55:00', arrivalAt: flight.arr_at },
      ],
    })
  })

  it('仅有经停次数、缺少时间或缺少航班号时不猜测航段', () => {
    for (const changes of [{ stopovers: null }, { stopovers: [{ airport: '丙机场' }] }, { title: '9C1234' }]) {
      const option = convert({ ...flight, ...changes })
      expect(option.flightSegments).toBeUndefined()
      expect(option.tags).toContain('经停 1 次')
    }
  })

  it('区分同车分段停留和不同车次换乘，避免重复显示经停标签', () => {
    const train = {
      mode: 'train', title: 'D01 → D01', tags: ['高铁', '丙站换乘', '经停 1 站'],
      transfer: { station: '丙站', sameStation: true, waitTime: '2分钟' },
    }
    expect(convert(train)).toMatchObject({ transportMode: 'train', tags: ['同车分段 丙站停留 2分钟', '高铁'] })
    const transfer = { ...train.transfer, waitTime: '1小时12分钟' }
    expect(convert({ ...train, title: 'D01 → G02', transfer }).tags).toEqual(['丙站换乘 72分钟', '高铁'])
  })

  it('无可售席别时不添加不存在的币种或残缺票价提示', () => {
    for (const field of ['price_basis', 'seat_availability']) {
      const option = convert({ mode: 'train', title: 'D01', [field]: '无可售席别', price_complete: false })
      expect(option.quote).toMatchObject({ amount: null, status: 'unverified', note: '无可售席别' })
    }
  })
})
