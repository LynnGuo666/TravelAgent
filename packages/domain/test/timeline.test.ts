import { expect, it } from 'vitest'
import { validatePage, resolveTimeline, type Block, type Page } from '../src/index.js'
const date = '2027-01-07'
const transport: Extract<Block, { type: 'choices' }> = {
  type: 'choices',
  id: 'back',
  title: '返程',
  kind: 'transport',
  selectedId: 'late',
  options: [
    {
      id: 'late',
      title: 'T7330',
      origin: '杭州东',
      destination: '上海虹桥',
      departureAt: date + 'T11:00:00',
      arrivalAt: date + 'T12:00:00',
      subtitle: '二等座',
    },
    {
      id: 'early',
      title: 'T7552',
      origin: '杭州东',
      destination: '上海虹桥',
      departureAt: date + 'T07:16:00',
      arrivalAt: date + 'T08:24:00',
      subtitle: '二等座',
    },
  ],
}
const timeline: Extract<Block, { type: 'timeline' }> = {
  type: 'timeline',
  id: 'day',
  title: '最后一天',
  date,
  items: [
    { time: '9:20–10:15', title: '回酒店取行李' },
    { time: '11:00–12:00', title: '11:00 杭州东站出发返沪', note: 'T7330 二等座，12:00 到上海虹桥。' },
  ],
}
function page(...blocks: Block[]): Page {
  return { title: '杭州', blocks }
}
function last(p: Page) {
  const block = p.blocks.find((b) => b.type === 'timeline')!
  return block.items.at(-1)!
}
it('旧页中唯一匹配的返程可联动，来不及时提示，改回后不留冲突或旧车次', () => {
  const old = page(timeline, transport)
  const a = validatePage(old)
  expect(last(a)).toMatchObject({ choiceId: 'back', time: '11:00–12:00' })
  expect(last(old).choiceId).toBeUndefined()
  const b = validatePage(page(a.blocks[0], { ...transport, selectedId: 'early' }))
  expect(last(b)).toMatchObject({
    time: '07:16–08:24',
    title: 'T7552 · 杭州东 → 上海虹桥',
    note: '二等座',
    conflict: expect.stringContaining('10:15'),
  })
  expect(JSON.stringify(last(b))).not.toContain('T7330')
  const c = validatePage(page(b.blocks[0], transport))
  expect(c).toEqual(a)
  expect(validatePage(c)).toEqual(c)
})
it('时间相同但没有车次、车站证据时不擅自联动，候选组模糊时保留原内容', () => {
  const lunch = { ...timeline, items: [{ time: '11:00–12:00', title: '午餐' }] }
  expect(last(validatePage(page(lunch, transport)))).toEqual(lunch.items[0])
  expect(last(validatePage(page(timeline, transport, { ...transport, id: 'other' })))).toEqual(
    timeline.items[1],
  )
})
it('明确引用需对应同天的有效备选组，过夜抵达时提示当日冲突', () => {
  const day = {
    ...timeline,
    items: [
      { choiceId: 'back', title: '车程' },
      { time: '20:00', title: '散步' },
    ],
  }
  expect(() => validatePage(page(day))).toThrow(/choiceId/)
  expect(() => validatePage(page(day, { ...transport, selectedId: undefined }))).toThrow(/selectedId/)
  expect(() => validatePage(page({ ...day, date: '2027-01-08' }, transport))).toThrow(/出发日期/)
  const overnight = { ...transport, options: [{ ...transport.options[0], arrivalAt: '2027-01-08T08:00:00' }] }
  const item = resolveTimeline(page(day, overnight), day)[0]
  expect(item.time).toEqual('11:00–01-08 08:00')
  expect(item.conflict).toContain('散步')
})
it('酒店与坐标同步，保留安排时间，校验退房日边界', () => {
  const day = {
    ...timeline,
    items: [
      { time: '9:00', choiceId: 'room', title: '寄存行李', point: { lat: 10, lng: 10, name: '旧酒店' } },
    ],
  }
  const point = { name: '新客栈', lat: 20, lng: 20 }
  const stay: Block = {
    type: 'choices',
    id: 'room',
    kind: 'stay',
    title: '住宿',
    selectedId: 'b',
    options: [
      {
        title: '新客栈',
        id: 'b',
        subtitle: '北街',
        point,
        quote: {
          status: 'quoted',
          source: '测试',
          amount: 320,
          currency: 'CNY',
          basis: 'stay',
          observedAt: '2027-01-01T10:00:00Z',
          date: '2027-01-05',
          nights: 2,
        },
      },
    ],
  }
  expect(last(validatePage(page(day, stay)))).toEqual({
    time: '9:00',
    choiceId: 'room',
    point,
    title: '新客栈',
    note: '北街',
  })
  expect(() => validatePage(page({ ...day, date: '2027-01-08' }, stay))).toThrow(/退房/)
})
