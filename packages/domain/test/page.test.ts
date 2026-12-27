import { describe, it, expect } from 'vitest'
import { BlockSchema, calculateBudget, maxTransportOptions, OptionSchema, validatePage, type Page, type Quote } from '../src/index.js'

function choice(id: string, amount: number | null, extra: Partial<Quote> = {}) {
  const quote: Quote = {
    source: '供应商',
    observedAt: '2026-12-28T07:00:00Z',
    basis: 'person',
    amount,
    currency: 'CNY',
    status: 'quoted',
    ...extra,
  }
  return {
    id,
    type: 'choices' as const,
    kind: 'other' as const,
    title: id,
    selectedId: 'a',
    options: [{ id: 'a', title: 'A', quote }],
  }
}
function trip(...blocks: Page['blocks']): Page {
  return { title: '杭州', travellers: 2, blocks }
}

describe('行程数据契约', () => {
  it('仅放宽交通组，仍限制单组和页面总量', () => {
    const options = Array.from({ length: maxTransportOptions }, (_, i) => ({ id: String(i), title: 'G' + i }))
    const block = { ...choice('out', 90), selectedId: '359', kind: 'transport' as const, options }
    expect(validatePage(trip(block)).blocks[0]).toMatchObject({ selectedId: '359' })
    expect(BlockSchema.safeParse({ ...block, options: [...options, { id: 'extra', title: '额外' }] }).success).toBe(false)
    for (const kind of ['other', 'stay', 'ticket', 'plan']) {
      expect(BlockSchema.safeParse({ ...block, kind, options: options.slice(0, 101) }).success).toBe(false)
    }
    expect(() => validatePage(trip(block, { ...block, id: 'back' }, choice('more', 30)))).toThrow(/10000/)
  })

  it('交通方式和整分钟耗时可缺省，兼容旧版标签', () => {
    const legacy = { id: 'a', title: 'G1', tags: ['240 分钟'] }
    expect(OptionSchema.parse(legacy)).toEqual(legacy)
    for (const transportMode of ['flight', 'train']) {
      const current = { ...legacy, transportMode, durationMinutes: 240 }
      expect(OptionSchema.parse(current)).toEqual(current)
    }
    expect(OptionSchema.safeParse({ ...legacy, transportMode: 'unknown' }).success).toBe(false)
    for (const durationMinutes of [0, -10, 1.5, '120', Infinity]) {
      expect(OptionSchema.safeParse({ ...legacy, durationMinutes }).success).toBe(false)
    }
  })

  it('保留中转航段和分段报价，预算只计一次选项总价', () => {
    const group = choice('去程', 1000)
    const [option] = group.options
    const flightSegments = [
      {
        flightNumber: 'CA101', origin: '龙嘉', destination: '首都', arrivalCode: 'PEK', arrivalTerminal: 'T3',
        departureAt: '2027-01-08T10:00', arrivalAt: '2027-01-08T11:55', quote: { ...option.quote, amount: 400 },
      },
      {
        flightNumber: 'CA201', origin: '首都', destination: '双流', departureCode: 'PEK', departureTerminal: 'T3',
        departureAt: '2027-01-08T16:00:00+08:00', arrivalAt: '2027-01-08T19:15:00+08:00', quote: { ...option.quote, amount: 600 },
      },
    ]
    const combined = { ...option, transportMode: 'flight', separateTickets: true, flightSegments }
    const parsed = OptionSchema.parse(combined)
    expect(parsed).toEqual(combined)
    const page = trip({ ...group, kind: 'transport', options: [parsed] })
    expect(calculateBudget(page).totals).toEqual([{ currency: 'CNY', quoted: 2000, estimated: 0 }])
    for (const invalid of [flightSegments.slice(1), Array(9).fill(flightSegments[0]),
      [flightSegments[0], { ...flightSegments[1], departureAt: '16:00' }]]) {
      expect(OptionSchema.safeParse({ ...combined, flightSegments: invalid }).success).toBe(false)
    }
  })

  it('拒绝重复段、丢失的选项、日期倒置和不安全的链接', () => {
    const a = choice('去程', 100)
    expect(() => validatePage(trip(a, a))).toThrow('行程块 ID 重复')
    expect(() => validatePage(trip({ ...a, selectedId: 'b' }))).toThrow('所选方案不存在')
    expect(() => validatePage({ ...trip(a), startDate: '2027-02-01', endDate: '2027-01-06' })).toThrow(
      '返程不能早于出发',
    )
    expect(() =>
      validatePage(trip({ ...a, options: [{ id: 'a', title: 'A', url: 'javascript:alert(1)' }] })),
    ).toThrow()
  })
  it('两人车票和整段住宿正确累加，不重复乘晚数，起价不参与', () => {
    const b = calculateBudget(
      trip(
        choice('车票', 100),
        choice('酒店', 217, { basis: 'stay', nights: 2 }),
        choice('门票', 458, { basis: 'ticket', status: 'starting' }),
      ),
    )
    expect(b.totals).toEqual([{ currency: 'CNY', quoted: 417, estimated: 0 }])
    expect(b.items.map((i) => i.total)).toEqual([200, 217, null])
  })
  it('即使模型把入住晚数填进数量，也不重复计算整段总价', () => {
    const page = trip(
      { ...choice('湖滨酒店', 1174, { basis: 'stay', nights: 2 }), quantity: 2 },
      { ...choice('其他房间', 108.5, { basis: 'night', nights: 2 }), quantity: 7 },
      { ...choice('包车', 180, { basis: 'group' }), quantity: 3 },
    )
    expect(calculateBudget(page).items.map((i) => i.total)).toEqual([1174, 217, 180])
  })
  it('每晚、每组计价分开，估价、币种、缺失和零价格可区分', () => {
    const b = calculateBudget(
      trip(
        choice('酒店', 108.5, { basis: 'night', nights: 2 }),
        choice('接送', 0.1, { basis: 'group', status: 'estimate' }),
        choice('小食', 0.2, { basis: 'group', status: 'estimate' }),
        choice('备选', 1, { basis: 'night' }),
        choice('免费', 0),
        choice('日本', 500, { currency: 'JPY' }),
        choice('待询', null),
        choice('税费未知', 200, { status: 'unverified' }),
      ),
    )
    expect(b.totals).toEqual([
      { currency: 'CNY', quoted: 217, estimated: 0.3 },
      { currency: 'JPY', quoted: 1000, estimated: 0 },
    ])
    expect(b.missing).toEqual(['待询'])
    expect(b.items.map((i) => i.total)).toEqual([217, 0.1, 0.2, null, 0, 1000, null])
  })
})
