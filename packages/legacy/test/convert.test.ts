import { describe, expect, it } from 'vitest'
import { calculateBudget, maxTransportOptions, PageSchema } from '@travel/domain'

import { convertLegacyTrip, LegacyInputError } from '../src/index.js'
import { fixture } from './fixture.js'

function choices(changes: Record<string, unknown> = {}) {
  return convertLegacyTrip({ ...fixture, ...changes }).page.blocks.filter(block => block.type === 'choices')
}

describe('travel-ui 快照', () => {
  it('保留旧链接凭证、时间、反馈、选择和图文内容，结果确定且不修改原对象', () => {
    const before = structuredClone(fixture)
    const record = convertLegacyTrip(fixture)
    expect(record).toMatchObject({
      id: fixture.id, token: fixture.token, confirmed: true, revision: 3,
      createdAt: '2027-06-01T02:00:00.000Z', updatedAt: '2027-06-02T01:00:00.000Z',
      page: { title: '山城两日', endDate: '2027-06-14', travellers: 2 },
      messages: [
        { role: 'user', content: '第二天晚点走', createdAt: '2027-06-01T02:08:00.000Z' },
        { role: 'user', content: '确认行程' },
      ],
    })
    const blocks = record.page.blocks
    expect(blocks.find(b => b.type === 'timeline')?.items[1].note).toContain('步行 15 分钟')
    expect(blocks.find(b => b.type === 'map')?.points).toHaveLength(2)
    expect(blocks.find(b => b.type === 'text')?.text).toBe('轻装出发')
    expect(blocks.find(b => b.type === 'budget')?.note).toContain('未沿用')
    expect(JSON.stringify(record.page)).not.toMatch(/synthetic_token|not-a-real-credential|7777/)
    expect(PageSchema.parse(record.page)).toEqual(record.page)
    expect(convertLegacyTrip(fixture)).toEqual(record)
    expect(fixture).toEqual(before)
  })

  it('仅迁入白名单字段，正文链接脱敏，拒绝在正文中裸露的分享令牌', () => {
    const trip = convertLegacyTrip({
      ...fixture, notes: ['https://example.invalid/t/t1?k=' + fixture.token], private_key: 'never-forward',
    })
    expect(JSON.stringify(trip.page)).not.toMatch(/never-forward|synthetic_token/)
    expect(() => convertLegacyTrip({ ...fixture, title: fixture.token })).toThrow(/脱敏/)
  })

  it.each([null, {}, { id: '../oops' }, { token: '' }, { token: 'abc' }])('拒绝无效快照或凭证 %o', value => {
    expect(() => convertLegacyTrip(value && Object.keys(value).length ? { ...fixture, ...value } : value))
      .toThrow(LegacyInputError)
  })

  it('保留尚未排程的地点和草稿，时间按中国时区解释', () => {
    const draft = { id: fixture.id, token: fixture.token, title: '待定', created_at: '2027-01-01T00:00:00' }
    expect(convertLegacyTrip(draft)).toMatchObject({
      confirmed: false, createdAt: '2026-12-31T16:00:00.000Z', page: { blocks: [{ type: 'text' }] },
    })
    const trip = convertLegacyTrip({
      ...draft, startDate: '2028-02-28', intent: { places: [{ name: '码头', at: '09:00', day: 2 }] },
    })
    expect(trip.page.blocks[0]).toMatchObject({ type: 'timeline', date: '2028-02-29', items: [{ title: '码头' }] })
  })

  it('提示旧版地点不一致，绝不混合两套行程', () => {
    const trip = convertLegacyTrip({
      ...fixture,
      placesInput: [{ name: '山门' }],
      intent: { places: [{ name: '新城' }] },
    })
    expect(trip.warnings.join(' ')).toContain('地点不一致')
    expect(JSON.stringify(trip.page)).not.toContain('新城')
    expect(trip.page.blocks.find(b => b.type === 'timeline')?.items[0].title).toBe('山门')
  })

  it('损坏的候选列表不可无声地作为空草稿导入', () => {
    expect(() => choices({ segments: [{ offers: 'bad data' }] })).toThrow(/列表格式无效/)
    expect(() => choices({ hotels: [null] })).toThrow(/列表格式无效/)
  })
})

describe('交通与选择', () => {
  const leg = fixture.segments[0]

  it('保留推荐和实际选中项的区别，历史票价带来源和时间', () => {
    const [out, stay] = choices()
    expect(out.selectedId).toBe('B')
    expect(out.options[0].recommended).toBe(true)
    expect(out.options[1].quote).toMatchObject({
      source: '示例车票', amount: 120.5, basis: 'person', status: 'unverified',
      observedAt: '2027-06-01T02:01:00.000Z',
    })
    expect(stay.selectedId).toBe('H1')
    expect(stay.options[0].quote).toMatchObject({ amount: 100, basis: 'night', status: 'unverified' })
    expect(choices({ segments: [{ ...leg, chosen_id: null }] })[0].selectedId).toBe('B')
  })

  it('重新发布造成索引重置时丢弃旧批次，改期后不沿用过期班次', () => {
    const old = { ...leg, date: '2027-06-06', destination: '旧城' }
    const active = { ...leg, id: 'seg_new', chosen_id: 'C',
      offers: [...leg.offers, { id: 'C', title: '已改期', dep_at: '2027-06-06T11:00:00' }] }
    const trip = convertLegacyTrip({ ...fixture, segments: [old, { ...old, index: 1 }, active] })
    const groups = trip.page.blocks.filter(block => block.type === 'choices' && block.kind === 'transport')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ selectedId: undefined, options: [{ id: 'A' }, { id: 'B' }] })
    expect(JSON.stringify(trip.page)).not.toContain('旧城')
    expect(trip.warnings.join(' ')).toMatch(/重新发布.*日期不符.*已失效/)
  })

  it('相同段去重时只继承仍然有效的选择，不覆盖不同时间窗口', () => {
    const replacement = { ...leg, index: 1, id: 'seg_b', chosen_id: null }
    const later = { ...replacement, index: 2, id: 'seg_c', window: { notBefore: '15:00' } }
    const groups = choices({ segments: [leg, replacement, later], hotels: [] })
    expect(groups.map(group => group.selectedId)).toEqual(['B', undefined])
  })

  it('兼容旧 options 格式，返程按实际班次方向和日期', () => {
    const result = choices({ segments: [], hotels: [],
      options: { return: [{ title: 'D03', id: 'R', origin: '乙城', destination: '甲城', dep_at: '2027-06-14T12:00' }] },
      chosen: { return: { id: 'R' } } })
    expect(result[0].title).toBe('返程 · 乙城 → 甲城 · 2027-06-14')
    expect(result[0].selectedId).toBe('R')
  })

  it('保留分组卡片的原始价格、已选项与每天安排，旧价和旧合计不参与计算', () => {
    const { page } = convertLegacyTrip({
      id: fixture.id, token: fixture.token, title: '湖城两日', status: 'confirmed',
      hero: { destination: '湖城', travelers: '2 人', days: 2 },
      options: {
        outbound: { label: '出发', items: [
          { id: 'a', title: '早班', selected: true, recommended: true },
          { id: 'b', title: '午班', price: '¥300 起', sub: '午后到达', tags: ['直达'] },
        ] },
        hotel: { label: '住哪里', items: [{ id: 'h', title: '湖畔', price: '200', selected: true }] },
        return: { items: [{ id: 'r', title: '晚班', price: '300 元/人' }] },
      },
      decisions: [{ action: 'confirm', selected: { outbound: 'b', return: 'r' } }],
      days: [
        { date: '2027-01-02', title: '上山', items: [{ time: '14:00', text: '登高', note: '带水' }] },
        { date: '1 月 3 日', title: '下湖', items: [{ text: '坐船' }] },
      ],
      budget: { items: [{ label: '用餐', value: '¥150' }], total: '88888' },
    })
    expect(page).toMatchObject({ destination: '湖城', travellers: 2, startDate: '2027-01-02', endDate: '2027-01-03' })
    const groups = page.blocks.filter(b => b.type === 'choices')
    expect(groups.map(g => g.selectedId)).toEqual(['b', 'h', 'r'])
    expect(groups[0].options[1]).toMatchObject({ subtitle: '午后到达 · 旧价 ¥300 起', tags: ['直达'] })
    expect(groups[1]).toMatchObject({ kind: 'stay', title: '住哪里', options: [{ subtitle: '旧价 200' }] })
    expect(page.blocks.filter(b => b.type === 'timeline')).toMatchObject([
      { title: '上山', items: [{ time: '14:00', title: '登高', note: '带水' }] },
      { date: '2027-01-03', items: [{ title: '坐船' }] },
    ])
    expect(page.blocks.find(b => b.type === 'budget')?.note).toContain('用餐 ¥150')
    expect(JSON.stringify(page)).not.toContain('88888')
    expect(calculateBudget(page).totals).toEqual([])
    expect(groups.every(g => g.options.every(o => o.quote?.amount === null))).toBe(true)
  })

  it('整日班次保留原顺序及末班选择，不截断为前一百班', () => {
    const offers = Array.from({ length: 360 }, (_, i) => ({ id: String(i), title: '车次 ' + i }))
    const [group] = choices({ segments: [{ ...leg, offers, chosen_id: '359' }], decisions: [] })
    expect(group.options.map(o => o.id)).toEqual(offers.map(o => o.id))
    expect(group.selectedId).toBe('359')
  })

  it('交通与住宿各自超限时仍优先保留选择', () => {
    const offers = Array.from({ length: maxTransportOptions + 1 }, (_, i) => ({ id: String(i), title: '车次 ' + i }))
    const hotels = Array.from({ length: 101 }, (_, i) => ({ id: 'h' + i, name: '住处 ' + i, selected: i === 100 }))
    const [group, stay] = choices({ segments: [{ ...leg, offers, chosen_id: String(maxTransportOptions) }], hotels, decisions: [] })
    expect(group.options).toHaveLength(maxTransportOptions)
    expect(group.options[0].id).toBe(String(maxTransportOptions))
    expect(stay.options).toHaveLength(100)
    expect(stay.options[0].id).toBe('h100')
  })

  it('为无标识的酒店生成稳定编号，避免与已有酒店冲突', () => {
    const [group] = choices({ segments: [], hotels: [
      { name: '第一家', selected: true }, { id: 'legacy-option-1', name: '第二家' },
    ] })
    expect(group.options.map(o => o.title)).toEqual(['第一家', '第二家'])
    expect(group.options[0].id).toBe(group.selectedId)
  })
})

describe('历史供应商报价', () => {
  it('道旅只采信价格备注的明确总价，不把均价显示成入住总价', () => {
    const raw = { name: '旧酒店', provider: '道旅', displayPrice: 587, totalPrice: 587, currency: 'CNY' }
    const note = '查价成功。2晚总价：1,174CNY（约587CNY/晚）'
    const [group] = choices({ segments: [], hotels: [
      { ...raw, priceNote: note }, raw, { ...raw, priceNote: note, stayNights: 3 },
      { ...raw, priceNote: note, hasPrice: false }, { name: '未注明', totalPrice: 410 },
    ] })
    expect(group.options.map(o => o.quote)).toMatchObject([
      { amount: 1174, basis: 'stay', nights: 2, source: '道旅', status: 'unverified' },
      { amount: 587, basis: 'night' }, { amount: null }, { amount: null }, { amount: null },
    ])
  })

  it('途牛起价不改写为出行日期实价', () => {
    const [group] = choices({ segments: [], hotels: [], tickets: [{
      id: 't1', name: '公园', provider: '途牛', price: 100, startingPrice: true,
      validForDate: '2027-06-13', priceDate: '2027-06-20',
    }] })
    expect(group.options[0].quote).toMatchObject({ status: 'starting', date: '2027-06-20', basis: 'ticket' })
    expect(group.options[0].quote?.note).toContain('区间起价')
  })

  it('旧交通和酒店的待核金额以及区间起价都不进入新预算', () => {
    const { page } = convertLegacyTrip({ ...fixture, tickets: [
      { name: '公园', selected: true, startPrice: '120.50', departsDate: '2027-06-20' },
    ] })
    const budget = calculateBudget(page)
    expect(budget.items.map(item => item.quote.amount)).toEqual([120.5, 100, 120.5])
    expect(budget.items.every(item => item.total === null)).toBe(true)
    expect(budget.totals).toEqual([])
  })
})
