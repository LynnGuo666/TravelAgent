import { expect, it } from 'vitest'
import type { Page } from '@travel/domain'
import { context, internalTools } from '../src/context.js'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T02:00:00+08:00'
const date = '2027-01-07'
const day = {
  id: 'day', type: 'timeline', title: '返程日', date, items: [
    { title: '退房', choiceId: 'stay', time: '08:00', pointRef: 'q9.2' },
    { title: '前往车站', time: '09:20–10:15' },
    { title: '过时班次', time: '10:30', note: '旧席别', choiceId: 'back', conflict: '模型复制的警告' },
  ],
}
const train = {
  type: 'choices', id: 'back', title: '返程', kind: 'transport',
  options: [{ id: 'main', ref: 'q1.1' }, { id: 'early', ref: 'q1.2' }],
}
const stay = {
  type: 'choices', id: 'stay', title: '住宿', kind: 'stay',
  options: [{ id: 'east', ref: 'q2.1' }, { id: 'west', ref: 'q2.2' }],
}

function change(patch: Record<string, unknown>, previous: Page | null = null) {
  const book = new EvidenceBook()
  const line = { id: '1', origin: '杭州东', destination: '上海虹桥', seatClass: '二等座',
    trainNumber: 'T7330', departureAt: date + 'T11:00:00', arrivalAt: date + 'T12:00:00' }
  book.collect('travel_search_transport', { startDate: date }, {
    outboundTrains: [line,
      { ...line, id: '2', trainNumber: 'T7552', departureAt: date + 'T07:16:00', arrivalAt: date + 'T08:24:00' },
      { ...line, id: '3', origin: '上海虹桥', destination: '杭州东', trainNumber: 'G205' },
    ],
  })
  book.collect('travel_search_stays', { checkInDate: '2027-01-05', stayNights: 2 }, {
    hotels: [
      { id: 'a', name: '湖东客栈', address: '东街', lat: 30, lng: 120 },
      { id: 'b', name: '湖西客栈', address: '西街', lat: 30.1, lng: 120.1 },
    ],
  })
  return composePage({ reply: '已调整行程', ...patch }, previous, book, now).page!
}

function initial() {
  return change({ title: '杭州慢游', blocks: [day, train, stay] })
}

it('单程加住一晚时，次日清晨不能排在前一日晚间之后的同一日期内', () => {
  const startDate = '2027-01-05'
  const trip = { title: '西湖住一晚', startDate, endDate: '2027-01-06' }
  const first = { type: 'timeline', id: 'a', title: '湖滨', date: startDate }
  const evening = { title: '湖畔晚餐', time: '18:30–20:00' }
  const morning = { title: '早起散步', time: '8:30' }
  const mixed = { ...first, items: [evening, morning] }
  expect(() => change({ ...trip, blocks: [mixed] })).toThrow(/按日期拆分/)
  const next = change({ ...trip, blocks: [
    { ...first, items: [evening] },
    { ...first, id: 'b', date: trip.endDate, items: [morning] },
  ] })
  expect(next.blocks).toMatchObject([{ date: startDate }, { date: trip.endDate }])
  const old = { ...trip, blocks: [mixed] } as Page
  expect(change({ title: '旧行程' }, old).blocks).toEqual(old.blocks)
})

function state(previous: Page) {
  const messages = context({
    previous, message: '改掉行程冲突', preferences: {}, tools: [], now, history: [],
    signal: new AbortController().signal, onProgress: async () => {},
  })
  return JSON.parse(messages[1]!.content.split('\n')[1]!).currentPage
}

it('允许提前引用交通和住宿组，改选后重算时刻、酒店地点与冲突，保留原版', () => {
  const schema = JSON.stringify(internalTools.find(t => t.name === 'publish_page')!.parameters)
  expect(schema).toContain('"choiceId"')
  expect(schema).not.toContain('"conflict"')
  const original = initial()
  const changed = change({ selections: [
    { blockId: 'back', optionId: 'early' }, { blockId: 'stay', optionId: 'west' },
  ] }, original)
  expect(changed.blocks[0]).toMatchObject({ items: [
    { choiceId: 'stay', activity: '退房', title: '湖西客栈', time: '08:00', note: '西街', point: { lat: 30.1, lng: 120.1 } },
    { title: '前往车站' },
    { choiceId: 'back', title: expect.stringContaining('T7552'), time: '07:16–08:24',
      note: '二等座', conflict: expect.stringContaining('10:15') },
  ] })
  expect(original.blocks[0]).toMatchObject({ items: [
    { choiceId: 'stay', title: '湖东客栈', time: '08:00', point: { lat: 30, lng: 120 } },
    { title: '前往车站' },
    { choiceId: 'back', title: expect.stringContaining('T7330'), time: '11:00–12:00' },
  ] })
  expect(JSON.stringify(original)).not.toContain('conflict')
  expect(change({ selections: [
    { blockId: 'back', optionId: 'main' }, { blockId: 'stay', optionId: 'east' },
  ] }, changed)).toEqual(original)
})

it('后续对话可见所选班次、关联和冲突，大页面压缩后仍保留关键的关联信息', () => {
  const previous = change({ selections: [{ blockId: 'back', optionId: 'early' }] }, initial())
  const page = state(previous)
  expect(page.blocks[0].stops[2]).toMatchObject({ choiceId: 'back', conflict: expect.stringContaining('07:16') })
  expect(page.blocks[1]).toMatchObject({ selectedId: 'early', selected: { departureAt: date + 'T07:16:00' } })
  for (let i = 0; i < 40; i++) {
    previous.blocks.push({ type: 'text', title: '笔记', id: 'memo' + i, text: '长'.repeat(450) })
  }
  const compact = state(previous)
  expect(compact.blocks[0]).toMatchObject({ choiceIds: ['stay', 'back'] })
  expect(compact.blocks[1]).toMatchObject({ kind: 'transport', selectedId: 'early' })
})

it('阻止选项 id 冒充块 id、跨天错挂、删除仍有引用的块和静默复用旧用途', () => {
  const old = initial()
  expect(() => change({ blocks: [{ ...day, items: [{ title: '回家', choiceId: 'main' }] }] }, old)).toThrow(/choiceId/)
  expect(() => change({ blocks: [{ ...day, date: '2027-01-06' }] }, old)).toThrow(/出发日期/)
  expect(() => change({ removeBlockIds: ['back'] }, old)).toThrow(/choiceId/)
  const reversed = { ...train, options: [{ id: 'reverse', ref: 'q1.3' }] }
  expect(() => change({ blocks: [reversed] }, old)).toThrow(/用途或方向/)
  expect(() => change({ blocks: [{ ...train, id: 'stay' }], removeBlockIds: ['back', 'day'] }, old)).not.toThrow()
  const withoutSecondStay = change({ title: '杭州', blocks: [train,
    { ...day, items: [{ title: '交通', choiceId: 'back' }] },
  ] })
  expect(() => change({ blocks: [{ ...stay, id: 'back' }] }, withoutSecondStay)).toThrow(/用途或方向/)
  const replace = change({ blocks: [reversed, { ...day, items: [{ title: '去程', choiceId: 'back' }] }] }, old)
  expect(replace.blocks[0]).toMatchObject({ items: [{ title: expect.stringContaining('G205') }] })
})
