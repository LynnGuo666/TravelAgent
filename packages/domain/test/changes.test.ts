import { expect, it } from 'vitest'
import { compareRevisions, validatePage, type Block, type Page } from '../src/index.js'

const text = (id: string, content = '简短说明'): Block => ({
  type: 'text',
  title: '说明' + id,
  id,
  text: content,
})
const revision = (blocks: Block[], fields: Partial<Page> = {}, confirmed = false) => ({
  page: validatePage({ title: '杭州', blocks, ...fields }),
  confirmed,
})
const a = text('a'),
  b = text('b'),
  c = text('c')
const stop = { title: '西湖', time: '08:00' }
const point = { name: '西湖', lat: 30.25, lng: 120.15 }
const day = { id: 'd1', title: '西湖边', type: 'timeline' as const, items: [stop] }
const train = {
  type: 'choices' as const,
  kind: 'transport' as const,
  id: 'return',
  title: '返程',
  selectedId: 'first',
  options: [
    { id: 'first', title: 'G123', departureAt: '2027-01-02T15:00' },
    { id: 'second', title: 'G125', departureAt: '2027-01-02T18:00' },
  ],
}

it('元信息按旧版至新版说明变化，摘要和提醒不给出正文、令牌和链接', () => {
  const before = revision([a], { startDate: '2027-01-02', endDate: '2027-01-03', travellers: 1 }, true)
  const after = revision([a], {
    startDate: '2027-01-02',
    endDate: '2027-01-04',
    travellers: 2,
    destination: '杭州',
    title: '杭州三日 https://trips.example/t/abc?k=secret',
    summary: '永不回显',
    warnings: ['永不回显'],
  })
  const changes = compareRevisions(before, after)
  expect(changes.map((r) => r.label)).toEqual([
    '行程标题',
    '目的地',
    '出行日期',
    '出行人数',
    '行程简介',
    '出行提醒',
    '确认状态',
  ])
  expect(changes[2].detail).toContain('2027-01-03 → 2027-01-02 至 2027-01-04')
  expect(changes[3].detail).toBe('1 人 → 2 人')
  expect(changes[6].detail).toBe('待重新确认')
  expect(JSON.stringify(changes)).not.toMatch(/永不回显|secret|https/)
})

it('按 id 对照，增删不牵动其他区块，移动至首位只提示一次', () => {
  const before = revision([a, b, c])
  expect(compareRevisions(before, revision([text('x'), a, c]))).toEqual([
    { kind: 'added', label: '说明x', blockId: 'x' },
    { kind: 'removed', label: '说明b', blockId: 'b' },
  ])
  expect(compareRevisions(before, revision([c, a, b]))).toEqual([
    { kind: 'moved', label: '说明c', detail: '移至第 1 项', blockId: 'c' },
  ])
  expect(compareRevisions(before, revision([text('c', '新正文'), a, b]))).toMatchObject([
    { kind: 'changed', blockId: 'c', detail: '正文更新 · 移至第 1 项' },
  ])
})

it('展示改选、新的出发时刻和关联日程，忽略其他相同的备选组', () => {
  const linked = { ...day, items: [{ title: '回家', choiceId: train.id }] }
  const before = revision([train, linked, a])
  const after = revision([{ ...train, selectedId: 'second' }, linked, a])
  expect(compareRevisions(before, after)).toMatchObject([
    { kind: 'changed', label: '返程', detail: 'G123 15:00 → G125 18:00', blockId: 'return' },
    { kind: 'changed', label: '西湖边', detail: 'G123 → G125', blockId: 'd1' },
  ])
})

it('忽略查询时间、凭据化链接、证据 ID 和键顺序，仍能识别报价变化', () => {
  const quote = {
    source: '火车',
    amount: 90,
    currency: 'CNY',
    basis: 'person' as const,
    status: 'quoted' as const,
    observedAt: '2027-01-01T01:00Z',
    evidenceId: 'first',
  }
  const before = revision([{ ...train, options: [{ ...train.options[0], quote }] }])
  const refreshed = structuredClone(before)
  const block = refreshed.page.blocks[0]
  if (block.type !== 'choices') throw new Error('fixture')
  block.options[0] = {
    url: 'https://example.com/private',
    quote: { ...quote, observedAt: '2027-01-01T01:01Z', evidenceId: 'fresh' },
    ...train.options[0],
  }
  expect(compareRevisions(before, refreshed)).toEqual([])
  block.options[0].quote!.amount = 91
  expect(compareRevisions(before, refreshed)).toMatchObject([{ detail: '已选报价更新' }])
})

it('同日改时间、补定位和地图点坐标变化均可追溯，不输出原始坐标', () => {
  const map = { type: 'map' as const, id: 'map', title: '行程地图', points: [point] }
  const before = revision([day, map])
  const after = revision([
    { ...day, items: [{ ...stop, time: '10:00', point }] },
    { ...map, points: [{ ...point, lat: 30.26 }] },
  ])
  const changes = compareRevisions(before, after)
  expect(changes).toMatchObject([
    { blockId: 'd1', detail: '西湖 08:00 → 10:00 · 位置更新' },
    { blockId: 'map', detail: expect.stringContaining('位置') },
  ])
  expect(JSON.stringify(changes)).not.toContain('30.26')
})

it('完整遍历 100 个区块和清单末尾，限制长文本且不改写输入', () => {
  const list = {
    id: 'packing',
    type: 'checklist' as const,
    title: '出发前',
    items: Array.from({ length: 100 }, (_, i) => ({
      id: String(i),
      text: '证件 token=mySecret ' + '物品'.repeat(100),
      checked: false,
    })),
  }
  const before = revision([...Array.from({ length: 99 }, (_, i) => text(String(i))), list])
  const after = structuredClone(before)
  const block = after.page.blocks.at(-1)!
  if (block.type !== 'checklist') throw new Error('fixture')
  block.items[99].checked = true
  const original = structuredClone([before, after])
  const changes = compareRevisions(before, after)
  expect(changes).toMatchObject([
    { kind: 'changed', label: '出发前', detail: expect.stringContaining('已完成') },
  ])
  expect(changes[0].detail).not.toContain('mySecret')
  expect(changes[0].detail!.length).toBeLessThan(45)
  expect([before, after]).toEqual(original)
})
