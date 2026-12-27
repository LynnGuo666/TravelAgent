import { expect, it, vi } from 'vitest'
import type { ChatModel } from '@travel/ai'
import type { AgentInput, Tool } from '@travel/domain'
import { createAgent } from '../src/index.js'

const now = '2026-12-28T04:12:00+08:00'
const tool = 'travel_search_transport'
const past = '2026-01-05'
const future = '2027-01-05'
const search = { originCity: '上海', destination: '北京', oneWay: true, arriveBy: '15:00' }
const notice = { id: 'gap', type: 'text' as const, title: '班次', text: '未查到实时数据。' }
const turn = (name: string, args: object) => ({
  content: '', calls: [{ id: name, name, arguments: JSON.stringify(args) }],
})

function task(name: string, execute: Tool['execute']): AgentInput {
  return {
    message: '1 月 5 号上海去北京出差，飞机和高铁哪个划算？下午三点前到机场或车站。',
    now, previous: null, preferences: {}, history: [], signal: new AbortController().signal,
    tools: [{ name, inputSchema: { type: 'object' }, description: '只读查询', execute }],
    onProgress: async () => {},
  }
}

it('先前无结果再误填过去的年份，仍可纠正后查询，不能把错误日期当作无票发布', async () => {
  const execute = vi.fn(async (args: Record<string, unknown>) => args.startDate === future && !args.sources
    ? { outboundTrains: [{ trainNumber: 'G1', departureAt: future + 'T08:00', arrivalAt: future + 'T12:00',
      provider: '12306', totalPrice: 100, priceComplete: true, currency: 'CNY' }] }
    : { ok: false })
  let n = 0
  const model: ChatModel = { async complete(messages, tools) {
    const last = messages.at(-1)!.content
    switch (++n) {
      case 1: return turn(tool, { ...search, startDate: future, sources: ['flyai'] })
      case 2:
        expect(JSON.parse(last).ok).toBe(false)
        return turn(tool, { ...search, startDate: past })
      case 3:
        expect(execute).toHaveBeenCalledTimes(1)
        expect(messages[0]!.content).toContain('明年是 2027 年')
        expect(JSON.parse(last).reason).toContain('2026-12-28T04:12')
        expect(JSON.parse(last).reason).toContain(future)
        return turn('publish_page', { title: '去北京', reply: '未查到', blocks: [notice], startDate: past })
      case 4:
        expect(JSON.parse(last).ok).toBe(false)
        expect(tools.some(t => t.name === tool)).toBe(true)
        return turn(tool, { ...search, startDate: future })
      default:
        return turn('publish_page', { title: '去北京', reply: '查到高铁。', startDate: future,
          blocks: [{ id: 'out', title: '去程', type: 'choices', kind: 'transport',
            options: [{ id: 'a', ref: JSON.parse(last).groups[0].sample[0].ref }] }] })
    }
  } }
  const result = await createAgent({ model })(task(tool, execute))
  expect(execute).toHaveBeenCalledTimes(2)
  expect(execute.mock.calls.map(([args]) => args.startDate)).toEqual([future, future])
  expect(result.page).toMatchObject({ startDate: future, blocks: [{ options: [{ title: 'G1' }] }] })
})

it.each([
  [tool, { startDate: future, returnDate: past }],
  ['travel_search_stays', { checkInDate: past }],
  ['travel_search_attractions', { places: [{ visitDate: future }, { visitDate: past }] }],
] as const)('明确给定过期日期时不把 %s 实时报价自动挪到未来', async (name, args) => {
  const execute = vi.fn(async () => ({}))
  const model: ChatModel = { async complete(messages) {
    if (messages.at(-1)?.role !== 'tool') return turn(name, args)
    expect(JSON.parse(messages.at(-1)!.content).reason).toContain('明确')
    return turn('ask_user', { question: '这个日期已经过去，你想核对以前的行程吗？' })
  } }
  const input = { ...task(name, execute), message: '帮我查 2026 年 1 月 5 日当天的报价。' }
  expect((await createAgent({ model })(input)).page).toBeNull()
  expect(execute).not.toHaveBeenCalled()
})

it('北京时间凌晨可查询境外仍在进行的前一日', async () => {
  const execute = vi.fn(async () => ({}))
  const model: ChatModel = { async complete(messages) {
    if (messages.at(-1)?.role !== 'tool') return turn(tool, { startDate: '2026-12-27' })
    return turn('ask_user', { question: '还有其他可选日期吗？' })
  } }
  await createAgent({ model })({ ...task(tool, execute), now: '2026-12-27T20:12:00Z' })
  expect(execute).toHaveBeenCalledOnce()
})

it('旧行程回顾和改名都可以保留过去的日期', async () => {
  const execute = vi.fn(async () => ({}))
  const history = { title: '回顾', startDate: past, blocks: [notice], reply: '已整理。' }
  const run = createAgent({ model: { async complete() { return turn('publish_page', history) } } })
  const input = { ...task(tool, execute), message: '整理旧行程。' }
  expect((await run(input)).page?.startDate).toBe(past)
  const previous = { title: '旧标题', startDate: past, blocks: [notice] }
  expect((await run({ ...input, previous })).page?.startDate).toBe(past)
  expect(execute).not.toHaveBeenCalled()
})
