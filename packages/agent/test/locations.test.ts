import { expect, it } from 'vitest'
import { validatePage, type Page } from '@travel/domain'
import { createAgent } from '../src/index.js'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const now = '2026-12-28T03:00:00+08:00'
const west = { name: '岳王庙', lat: 30.25, lng: 120.13, coordinateSystem: 'WGS-84' as const }
const canal = { name: '运河广场', lat: 30.31, lng: 120.14, coordinateSystem: 'GCJ-02' as const }
const one = { title: '岳王庙与北山街晨间散步', time: '09:00', note: '请核对开放时间', point: west }
const two = { title: '运河广场傍晚散步', time: '17:30', point: canal }
const day = { type: 'timeline' as const, id: 'day', title: '慢游', date: '2027-01-07' }
const route = { type: 'map' as const, id: 'map', title: '沿途' }
const before = validatePage({
  title: '杭州',
  destination: '杭州',
  blocks: [
    { ...day, items: [one, two] },
    { ...route, points: [west, canal] },
  ],
})
const revise = (args: object, previous: Page = before) =>
  composePage({ reply: '已调整', ...args }, previous, new EvidenceBook(), now).page!

it('重排日程或新增停靠点后，同日唯一同名的景点保留原有位置及不受影响的备注', () => {
  const next = revise({
    blocks: [
      {
        ...day,
        items: [
          { title: '吃午饭' },
          { title: two.title, time: '13:30' },
          { title: one.title, time: one.time },
        ],
      },
    ],
  })
  expect(next.blocks[0]).toMatchObject({ items: [{ title: '吃午饭' }, { time: '13:30', point: canal }, one] })
  expect(next.blocks[1]).toEqual(before.blocks[1])
  expect(before.blocks[0]).toMatchObject({ items: [one, two] })
})
it('改名、同名歧义、移除关联及改城市时不自动保留旧坐标', () => {
  const duplicate = validatePage({
    ...before,
    blocks: [{ ...day, items: [one, { ...two, title: one.title }] }],
  })
  const patch = (items: unknown[]) => ({ blocks: [{ ...day, items }] })
  const output = [
    revise(patch([{ title: '其他地点' }])),
    revise(patch([{ title: one.title }]), duplicate),
    revise(patch([{ title: one.title, pointRef: null, note: null, time: one.time }])),
    revise({ ...patch([{ title: one.title }]), destination: '南京', removeBlockIds: ['map'] }),
    revise(patch([{ title: one.title }, { title: one.title }])),
  ]
  for (const p of output) expect(JSON.stringify(p.blocks[0])).not.toMatch(/"point"|"note"/)
})
it('旧地点可显式移动到新的日程和地图，不能当成报价或跨目的地套用', () => {
  const next = revise({
    blocks: [
      { ...day, items: [{ title: '拜访岳王庙', pointRef: 'p2.1' }] },
      { ...route, pointRefs: ['p1.2', 'p2.1'] },
    ],
  })
  expect(next.blocks).toMatchObject([{ items: [{ point: west }] }, { points: [canal, west] }])
  for (const key of ['p0.1', 'p1.8', 'p10.1'])
    expect(() => revise({ blocks: [{ ...route, pointRefs: [key] }] })).toThrow()
  expect(() =>
    revise({ destination: '南京', removeBlockIds: ['day'], blocks: [{ ...route, pointRefs: ['p2.1'] }] }),
  ).toThrow()
  expect(() =>
    revise({
      blocks: [
        { id: 'stay', type: 'choices', kind: 'stay', title: '酒店', options: [{ id: 'a', ref: 'p2.1' }] },
      ],
    }),
  ).toThrow()
})
it('模型能从上下文和 read_block 找到旧地点，编辑位置无需重复查询', async () => {
  let turn = 0
  const agent = createAgent({
    model: {
      async complete(messages) {
        const first = turn++ === 0
        if (first) expect(messages[1]?.content).toContain('p1.1')
        else
          expect(JSON.parse(messages.at(-1)!.content)).toMatchObject({
            points: [{ pointRef: 'p2.1' }, { pointRef: 'p2.2' }],
          })
        return {
          content: '',
          calls: [
            {
              id: 'next',
              name: first ? 'read_block' : 'publish_page',
              arguments: JSON.stringify(
                first
                  ? { blockId: 'map' }
                  : { reply: '更新好了', blocks: [{ ...route, pointRefs: ['p2.2', 'p2.1'] }] },
              ),
            },
          ],
        }
      },
    },
  })
  const result = await agent({
    message: '地图上交换两个点',
    history: [],
    preferences: {},
    previous: before,
    now,
    signal: AbortSignal.timeout(5000),
    onProgress: async () => {},
    tools: [],
  })
  expect(result.page?.blocks[1]).toMatchObject({ points: [canal, west] })
})
