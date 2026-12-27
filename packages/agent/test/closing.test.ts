import { describe, expect, it, vi } from 'vitest'
import type { ChatModel, FunctionSpec, ToolCall } from '@travel/ai'
import { calculateBudget, type AgentInput, type Tool } from '@travel/domain'
import { createAgent } from '../src/index.js'

const startDate = '2027-01-05'
const endDate = '2027-01-07'

function task(tools: Tool[]): AgentInput {
  return {
    message: '从上海去杭州，一个人，慢逛西湖和运河。请查高铁去返各两个备选和两三家酒店两晚总价，安排每天的行程、地图和预算。',
    now: '2026-12-28T10:00:00+08:00', preferences: {}, history: [], previous: null,
    signal: new AbortController().signal, onProgress: vi.fn(async () => {}), tools,
  }
}

function request(name: string, data: unknown, id = 'call'): ToolCall {
  return { id, name, arguments: JSON.stringify(data) }
}

function finished(functions: readonly FunctionSpec[]) {
  return functions.length === 2 && functions.every(f => ['publish_page', 'ask_user'].includes(f.name))
}

const tool = (name: string, execute: Tool['execute']): Tool => ({
  name, description: '只读查询', inputSchema: { type: 'object' }, execute,
})

function trips(date: string, origin: string, destination: string) {
  return Array.from({ length: 40 }, (_, i) => ({
    id: date + '-' + i, trainNumber: 'G' + (i + 1), origin, destination, provider: '12306',
    departureAt: date + 'T08:00:00', arrivalAt: date + 'T09:00:00',
    currency: 'CNY', priceComplete: true, totalPrice: 100 + i,
  }))
}

const finalAnswer = request('publish_page', {
  title: '部分行程', reply: '缺少实时信息，已标出待核实事项。',
  blocks: [{ id: 'notice', title: '待核实', type: 'text', text: '酒店信息尚未取得。' }],
})

describe('控制研究预算并保留可验证的交付机会', () => {
  it('长任务淘汰历史工具消息后，能用第一轮去返、酒店、地点证据交付，并留出纠错机会', async () => {
    const tools = [
      tool('travel_search_transport', async () => ({
        outboundTrains: trips(startDate, '上海', '杭州'), returnTrains: trips(endDate, '杭州', '上海'),
      })),
      tool('travel_search_stays', async () => ({
        hotels: [1174, 1198, 628].map((totalPrice, i) => ({
          id: 'h' + i, name: '湖滨旅舍' + i, provider: '道旅', currency: 'CNY',
          priceComplete: true, stayNights: 2, totalPrice,
        })),
      })),
      tool('travel_map_search_places', async () => ({
        coordinateSystem: 'WGS-84', places: [{ name: '西湖', lat: 30.25, lng: 120.15 }, { name: '运河', lat: 30.31, lng: 120.16 }],
      })),
    ]
    const input = task(tools)
    let turns = 0
    let attempts = 0
    const model: ChatModel = {
      async complete(messages, functions) {
        turns++
        if (turns === 1) return { content: '', calls: [
          request('travel_search_transport', { startDate, returnDate: endDate }, 'rail'),
          request('travel_search_stays', { city: '杭州', checkInDate: startDate, stayNights: 2 }, 'stay'),
          request('travel_map_search_places', { city: '杭州' }, 'places'),
        ] }
        if (!finished(functions)) {
          // Reproduce a model that prefers additional research whenever tools are offered.
          expect(messages[0]!.content).toContain('剩余研究上限')
          return { content: '', calls: [1, 2, 3].map(i =>
            request('review_results', { queryId: 'q1', offset: turns * 3 + i }, 'review' + i)) }
        }
        expect(messages.some(m => m.role === 'tool' && m.callId === 'rail')).toBe(false)
        const memory = messages.find(m => m.content.includes('先前查询的候选摘要'))!
        const groups: { field: string; sample: { ref: string }[] }[] = JSON.parse(memory.content.split('\n')[1]!)
        const refs = (field: string) => groups.find(g => g.field === field)!.sample.map(s => s.ref)
        expect(refs('outboundTrains').length).toBeGreaterThanOrEqual(2)
        expect(refs('returnTrains').length).toBeGreaterThanOrEqual(2)
        expect(refs('hotels').length).toBeGreaterThanOrEqual(3)
        expect(refs('places')).toHaveLength(2)
        attempts++
        if (attempts === 1) return { content: '', calls: [request('publish_page', { reply: '完成' })] }
        expect(JSON.parse(messages.at(-1)!.content).ok).toBe(false)
        const options = (field: string, count = 2) => refs(field).slice(0, count).map(ref => ({ ref, id: ref }))
        return { content: '', calls: [request('publish_page', {
          title: '杭州三日慢游', reply: '已整理就绪。', startDate, endDate,
          blocks: [
            { id: 'out', title: '去程', type: 'choices', kind: 'transport', options: options('outboundTrains') },
            { id: 'back', title: '返程', type: 'choices', kind: 'transport', options: options('returnTrains') },
            { id: 'stay', title: '住宿', type: 'choices', kind: 'stay', options: options('hotels', 3) },
            ...[startDate, '2027-01-06', endDate].map((date, i) =>
              ({ id: date, type: 'timeline', date, title: '慢游', items: [{ title: ['西湖', '运河', '返程'][i] }] })),
            { id: 'map', title: '地图', type: 'map', pointRefs: refs('places') },
            { id: 'budget', title: '费用', type: 'budget' },
          ],
        })] }
      },
    }
    const result = await createAgent({ model })(input)
    expect(turns).toBeLessThanOrEqual(14)
    expect(attempts).toBe(2)
    expect(result.page?.blocks.length).toBe(8)
    expect(calculateBudget(result.page!).items).toHaveLength(3)
  })

  it('单轮并发调用超出剩余额度时按上限执行，拒绝隐藏工具后仍能交付', async () => {
    const execute = vi.fn(async () => ({ ok: true }))
    let turns = 0
    const model: ChatModel = { async complete(messages, functions) {
      turns++
      if (turns === 1) {
        return { content: '', calls: [1, 2, 3, 4].map(i => request('lookup', { i }, 'x' + i)) }
      }
      expect(finished(functions)).toBe(true)
      if (turns === 2) {
        expect(JSON.parse(messages.at(-1)!.content).reason).toContain('额度')
        return { content: '', calls: [request('lookup', { i: 5 })] }
      }
      return { content: '', calls: [finalAnswer] }
    } }
    const result = await createAgent({ model, maxCalls: 2 })(task([tool('lookup', execute)]))
    expect(execute).toHaveBeenCalledTimes(2)
    expect(result.page?.title).toBe('部分行程')
  })

  it('持续查不到结果时及时停止重复请求，不穷举供应商', async () => {
    const execute = vi.fn(async () => { throw new Error('timeout') })
    const model: ChatModel = { async complete(_messages, functions) {
      return { content: '', calls: [finished(functions) ? finalAnswer : request('lookup', {})] }
    } }
    const result = await createAgent({ model })(task([tool('lookup', execute)]))
    expect(execute).toHaveBeenCalledTimes(2)
    expect(result.page?.title).toBe('部分行程')
  })
})
