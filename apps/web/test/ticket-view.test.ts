import type { Block, Page } from '@travel/domain'
import { expect, it } from 'vitest'
import { modeFromUrl, modes } from '../src/searchMode'
import { ticketView } from '../src/ticketView'

const train = {
  id: 'rail',
  title: 'G1',
  origin: '上海虹桥',
  destination: '北京南',
  transportMode: 'train' as const,
}
const flight = { id: 'air', title: 'MU1234', transportMode: 'flight' as const }
const travel: Block = {
  type: 'choices',
  id: 'out',
  title: '去程',
  kind: 'transport',
  options: [train, flight],
  selectedId: 'rail',
}
const text: Block = { type: 'text', id: 'intro', title: '提示', text: '接驳时间另计' }
const cost: Block = { type: 'budget', id: 'cost', title: '票价' }
const item = { choiceId: 'out', title: 'G1 · 上海虹桥 → 北京南' }
const day: Block = { type: 'timeline', id: 'day', title: '当天', items: [item] }
const page: Page = { title: '上海到北京', blocks: [text, travel, day, cost] }

it('链接只接受已知的查票模式，等待回复时保留用户所选的查询方式', () => {
  expect(modeFromUrl('?mode=constructor')).toBe('plan')
  expect(modeFromUrl('?mode=invalid')).toBe('plan')
  for (const key of ['train', 'flight', 'transport'] as const) {
    expect(modeFromUrl('?mode=' + key)).toBe(key)
    expect(ticketView(null, modes[key].prefix + '上海到北京').mode).toBe(key)
  }
  expect(ticketView(null, '我要去上海').mode).toBe('plan')
})

it('纯查票把候选提前，只省略完全重复的班次，原始版本保持不变', () => {
  const view = ticketView(page)
  expect(view.mode).toBe('transport')
  expect(view.page?.blocks).toEqual([travel, text, cost])
  expect(page.blocks).toEqual([text, travel, day, cost])
  for (const row of [train, flight]) {
    expect(ticketView({ ...page, blocks: [{ ...travel, options: [row], selectedId: row.id }] }).mode).toBe(
      row.transportMode,
    )
  }
  expect(
    ticketView({ ...page, blocks: [{ ...travel, options: [{ id: 'old', title: '旧班次' }] }] }).mode,
  ).toBe('transport')
})

it('日程含真实安排、冲突、备注或新增酒店时使用完整行程视图', () => {
  const extras: Block[] = [
    { ...day, items: [item, { title: '开会' }] },
    { ...day, items: [{ ...item, title: '另有安排' }] },
    { ...day, items: [{ ...item, note: '提前候车' }] },
    { ...day, items: [{ ...item, conflict: '时间冲突' }] },
    { ...travel, id: 'hotel', kind: 'stay' },
  ]
  for (const block of extras) {
    const original = { ...page, blocks: [travel, block] }
    const view = ticketView(original, modes.flight.prefix)
    expect(view.mode).toBe('plan')
    expect(view.page).toBe(original)
  }
})
