import { describe, expect, it, vi } from 'vitest'
import { calculateBudget, type AgentInput, type Page, type Tool } from '@travel/domain'
import { type AssistantTurn, type ChatMessage, type ChatModel, type ToolCall } from '@travel/ai'
import { createAgent } from '../src/index.js'

const day = '2027-01-05'
const now = '2026-12-28T02:00:00+08:00'
const trip = { title: '杭州三日', startDate: day, endDate: '2027-01-07', destination: '杭州', travellers: 2 }
const args = { city: '杭州', checkInDate: day, stayNights: 2 }
const hotel = {
  id: '1001', name: '湖边旅舍', provider: '道旅', stayNights: 2, totalPrice: 217, nightlyPrice: 108.5,
  priceComplete: true, currency: 'CNY', bookingUrl: 'https://example.test/room/1001',
}
const stay: Tool = {
  name: 'travel_search_stays',
  description: '住宿',
  inputSchema: {
    type: 'object', properties: { city: { type: 'string' }, checkInDate: { type: 'string' }, stayNights: { type: 'integer' } },
    required: ['city', 'checkInDate', 'stayNights'],
  },
  async execute() { return { ok: true, queriedAt: now, hotels: [hotel] } },
}
const block = { type: 'text', title: '亮点', id: 'details', text: '游湖，傍晚沿山路散步' }
const stayBlock = {
  id: 'accommodation', type: 'choices', kind: 'stay', title: '酒店', options: [{ id: 'A', ref: 'q1.1' }],
}

function input(overrides?: Partial<AgentInput>): AgentInput {
  return {
    message: '去杭州三天', history: [], previous: null, preferences: {}, now,
    tools: [stay], signal: new AbortController().signal, onProgress: vi.fn(async () => {}), ...overrides,
  }
}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function call(name: string, data: unknown, id = 'call'): ToolCall {
  return { name, id, arguments: JSON.stringify(data) }
}

function publish(data: unknown): ToolCall {
  return call('publish_page', data)
}

function script(...steps: (ToolCall | ToolCall[] | ((messages: readonly ChatMessage[]) => ToolCall))[]): ChatModel {
  return {
    async complete(messages): Promise<AssistantTurn> {
      const step = steps.shift()
      if (!step) throw new Error('测试模型没有更多回复')
      return { content: '', calls: typeof step === 'function' ? [step(messages)] : Array.isArray(step) ? step : [step] }
    },
  }
}

function last(messages: readonly ChatMessage[]) {
  return JSON.parse(messages.at(-1)!.content)
}

describe('旅行专家', () => {
  it('交付时提供精简写作提示，首版可省略副标题和摘要并保留必要提醒', async () => {
    const page = { ...trip, blocks: [block], warnings: ['雨天改走湖边平路。'] }
    const reply = '已安排湖边散步和雨天备选。'
    const model: ChatModel = {
      async complete(messages, functions) {
        expect(messages[0]!.content).toMatch(/短标题/)
        const ask = functions.find(f => f.name === 'ask_user')!
        expect(ask.parameters).toMatchObject({
          properties: { question: { description: expect.stringMatching(/一句.*开放问题.*不预设.*不列选项/) } },
        })
        const tool = functions.find(f => f.name === 'publish_page')!
        expect(tool.parameters).toMatchObject({
          required: ['reply'],
          properties: {
            reply: { description: expect.stringMatching(/变化/) },
            subtitle: { description: expect.stringMatching(/省略/) },
            summary: { description: expect.stringMatching(/取舍/) },
            blocks: { description: expect.stringMatching(/只查交通.*choices.*budget.*时间轴/) },
          },
        })
        return { content: '', calls: [publish({ ...page, reply })] }
      },
    }
    expect(await createAgent({ model, maxRounds: 1 })(input())).toEqual({ page, reply })
  })

  it('简短修订不会删节用户要求保留的说明、风险和备注', async () => {
    const previous: Page = {
      ...trip, subtitle: '和家人同行', summary: '老人出行，以坡度平缓的步道为主。',
      warnings: ['避开湿滑路段。'],
      blocks: [{ id: 'walk', type: 'timeline', title: '湖边散步', date: day,
        items: [{ title: '沿湖休息', note: '不走台阶，遇到陡坡时沿原路返回。' }] }],
    }
    const title = '湖畔慢游'
    const reply = '已改名。'
    const model = script(publish({ title, reply }))
    const result = await createAgent({ model })(input({ previous, message: '只改名为湖畔慢游，保留原文' }))
    expect(result).toEqual({ page: { ...previous, title }, reply })
  })

  it('来意未明可直接追问，跨午夜的简短补充带上原问题、发言时间和用户原话', async () => {
    const first = '明天去杭州'
    const question = '从哪里出发，这趟有什么打算？'
    const answer = '上海出发，上午十点前到的高铁有哪些？'
    const search = { originCity: '上海', destination: '杭州', startDate: day, oneWay: true,
      travelTypes: ['train'], arriveBy: '10:00' }
    const execute = vi.fn(async () => ({ outboundTrains: [{
      trainNumber: 'G1', provider: '12306', priceComplete: true, currency: 'CNY', totalPrice: 70,
      departureAt: day + 'T08:00:00', arrivalAt: day + 'T09:00:00',
    }] }))
    const lodging = vi.fn(stay.execute)
    const tools = [{ name: 'travel_search_transport', description: '查票', inputSchema: { type: 'object' }, execute },
      { ...stay, execute: lodging }]
    const model = script(messages => {
      expect(messages[0]!.content).toContain('不让用户先选模式')
      expect(messages.at(-1)).toEqual({ role: 'user', content: first })
      return call('ask_user', { question })
    }, messages => {
      expect(messages.at(-1)).toEqual({ role: 'user', content: answer })
      expect(JSON.parse(messages[1]!.content.split('\n')[1]!)).toMatchObject({
        history: [
          { role: 'user', content: first, createdAt: '2027-01-04T23:59:00.000+08:00' },
          { role: 'assistant', content: question },
        ],
        currentPage: null,
      })
      return call('travel_search_transport', search)
    }, publish({ title: '沪杭高铁', reply: '已查到可选班次。', blocks: [
      { id: 'out', type: 'choices', kind: 'transport', title: '去程', options: [{ id: 'a', ref: 'q1.1' }] },
      { id: 'cost', type: 'budget', title: '票价' },
    ] }))
    const run = createAgent({ model })
    const result = await run(input({ tools, message: first, now: '2027-01-04T23:59:00+08:00' }))
    expect(result).toEqual({ reply: question, page: null })
    expect(execute).not.toHaveBeenCalled()
    const next = await run(input({ tools, message: answer, now: day + 'T00:01:00+08:00', history: [
      { role: 'user', content: first, createdAt: '2027-01-04T15:59:00Z' },
      { role: 'assistant', content: result.reply, createdAt: '2027-01-04T15:59:04Z' },
    ] }))
    expect(execute).toHaveBeenCalledExactlyOnceWith(search, expect.any(AbortSignal))
    expect(lodging).not.toHaveBeenCalled()
    expect(next.page!.blocks).toMatchObject([{ kind: 'transport', options: [{ transportMode: 'train' }] }, { type: 'budget' }])
  })

  it('纯自然语言查差旅，模型可按到站时限检索并在同程重复计费后纠正为单一备选组', async () => {
    const message = '1 月 5 日从北京去上海出差，下午一点前到站或落地，飞机和高铁怎么选？'
    const search = { originCity: '北京', destination: '上海', startDate: day, oneWay: true,
      travelTypes: ['flight', 'train'], arriveBy: '13:00' }
    const execute = vi.fn(async () => {
      const fare = { provider: '测试', currency: 'CNY', priceComplete: true, departureAt: day + 'T08:00:00' }
      return {
        outboundTrains: [{ ...fare, trainNumber: 'G1', origin: '北京南', destination: '上海虹桥',
          arrivalAt: day + 'T12:30:00', totalPrice: 550 }],
        outboundFlights: [{ ...fare, flightNumber: 'MU1', origin: 'PEK', destination: 'SHA',
          arrivalAt: day + 'T10:30:00', totalPrice: 650 }],
      }
    })
    const transport = { name: 'travel_search_transport', description: '查票', inputSchema: { type: 'object' }, execute }
    const lodging = vi.fn(stay.execute)
    const head = { reply: '已比较可按时抵达的班次。', title: '京沪差旅' }
    const outbound = { id: 'out', type: 'choices', title: '去程', kind: 'transport' }
    const rail = { id: 'rail', ref: 'q1.1' }, air = { id: 'air', ref: 'q1.2' }
    const model = script(messages => {
      expect(messages.at(-1)!.content).toBe(message)
      expect(messages[0]!.content).toContain('不追问住宿和景点')
      expect(messages[0]!.content).toContain('arriveBy')
      expect(messages[0]!.content).toContain('只查火车票')
      expect(messages[0]!.content).toContain('不分析数据源')
      expect(messages[0]!.content).toContain('指定的总数或每类数量')
      return call(transport.name, search)
    }, publish({ ...head, blocks: [
      { ...outbound, options: [rail] }, { ...outbound, id: 'another', options: [air] },
    ] }), messages => {
      expect(last(messages).reason).toMatch(/重复费用/)
      return publish({ ...head, blocks: [
        { ...outbound, options: [rail, air] }, { id: 'cost', type: 'budget', title: '交通费用' },
      ] })
    })
    const result = await createAgent({ model })(input({ message, tools: [transport, { ...stay, execute: lodging }] }))
    expect(execute).toHaveBeenCalledExactlyOnceWith(search, expect.any(AbortSignal))
    expect(lodging).not.toHaveBeenCalled()
    expect(result.page!.blocks).toMatchObject([
      { kind: 'transport', options: [{ transportMode: 'train' }, { transportMode: 'flight' }] },
      { type: 'budget' },
    ])
    expect(calculateBudget(result.page!).items.map(item => item.total)).toEqual([550])
  })

  it('使用真实供应商数据，整段两晚房费只计一次，门票起价、未含税机票不进入合计', async () => {
    const tickets: Tool = {
      name: 'travel_search_attractions', description: '门票', inputSchema: { type: 'object' },
      async execute() {
        return { offers: [{
          id: 'ticket1', provider: '途牛', name: '宋城', productName: '亲子票', price: 458,
          priceDate: '2027-01-15', requestedDate: day, currency: 'CNY', startingPrice: true, priceComplete: false,
        }] }
      },
    }
    const transport: Tool = {
      name: 'travel_search_transport', description: '交通', inputSchema: { type: 'object' },
      async execute() {
        const base = { departureAt: day + 'T06:17:00', arrivalAt: day + 'T14:30:00', currency: 'CNY' }
        return {
          outboundTrains: [{ ...base, id: 'T146', trainNumber: 'T146', provider: '12306',
            totalPrice: 783, priceComplete: true, seatClass: '二等座' }],
          returnFlights: [{ ...base, id: 'CA999', flightNumber: 'CA999', provider: '飞猪',
            priceComplete: false, totalPrice: 100, priceBasis: '税费待核' }],
        }
      },
    }
    const model = script(
      call(stay.name, args),
      call(tickets.name, {}),
      call(transport.name, { startDate: day }),
      publish({ ...trip, reply: '比较了酒店、门票和交通。', blocks: [
        { ...stayBlock, options: [{ id: 'A', ref: 'q1.1', title: '不能替换酒店名称' }] },
        { id: 'ticket', type: 'choices', kind: 'ticket', title: '门票', options: [{ id: 't', ref: 'q2.1' }] },
        { id: 'out', type: 'choices', kind: 'transport', title: '去程', options: [{ id: 'T', ref: 'q3.1' }] },
        { id: 'back', type: 'choices', kind: 'transport', title: '返程', options: [{ id: 'F', ref: 'q3.2' }] },
        { id: 'meal', type: 'choices', kind: 'other', title: '餐费',
          options: [{ id: 'meal1', title: '简餐', estimate: { amount: 80, currency: 'CNY', basis: 'person', note: '两顿' } }] },
        { id: 'total', type: 'budget', title: '费用' },
      ] }),
    )
    const result = await createAgent({ model })(input({ tools: [stay, tickets, transport] }))
    const budget = calculateBudget(result.page!)
    expect(budget.totals).toEqual([{ currency: 'CNY', quoted: 217 + 783 * 2, estimated: 160 }])
    expect(budget.items[0]).toMatchObject({ option: '湖边旅舍', quote: {
      amount: 217, source: '道旅', basis: 'stay', nights: 2, evidenceId: '道旅/1001', observedAt: new Date(now).toISOString(),
    } })
    expect(budget.items[1]).toMatchObject({ total: null, quote: {
      status: 'starting', date: '2027-01-15', note: expect.stringContaining('2027-01-05'),
    } })
    expect(budget.items[2]).toMatchObject({ option: 'T146', total: 1566 })
    expect(budget.items[3]).toMatchObject({ total: null, quote: { status: 'unverified', note: '税费待核' } })
  })

  it('按席别引用实际车票，不能拿最低票价配另一席别，售罄席别不可选', async () => {
    const tool: Tool = {
      name: 'travel_search_transport', description: '交通', inputSchema: { type: 'object' },
      async execute() {
        return { outboundTrains: [{
          id: 'train', trainNumber: 'T146', provider: '12306', priceComplete: true, totalPrice: 783, currency: 'CNY',
          seatClass: '二等座', departureAt: day + 'T06:17:00', arrivalAt: day + 'T14:30:00',
          seatOptions: [
            { name: '商务座', price: 2673, available: false, availability: '无' },
            { name: '一等座', price: 1253, available: true, availability: '4', count: 4 },
            { name: '二等座', price: 783, available: true, availability: '有' },
          ],
        }] }
      },
    }
    const model = script(call(tool.name, { startDate: day }), messages => {
      const seat = last(messages).groups[0].sample[0]
      expect(seat.alternateSeats).toEqual([{ ref: 'q1.1.s1', name: '一等座', amount: 1253, availability: '4' }])
      return publish({ ...trip, reply: '已选一等座', blocks: [
        { id: 'out', type: 'choices', kind: 'transport', title: '去程', options: [{ id: 'first', ref: 'q1.1.s1' }] },
      ] })
    })
    const result = await createAgent({ model })(input({ tools: [tool] }))
    expect(calculateBudget(result.page!).items[0]).toMatchObject({ total: 2506, quote: { amount: 1253 } })
    expect(result.page!.blocks[0]).toMatchObject({ options: [{ subtitle: expect.stringContaining('一等座') }] })
  })

  it('旧网关错误地将每晚参考价写入 totalPrice 时，不展示成多晚总价', async () => {
    const execute: Tool['execute'] = async () => ({
      hotels: [{ ...hotel, totalPrice: 587, nightlyPrice: 587, priceComplete: undefined }],
    })
    const model = script(call(stay.name, args), messages => {
      expect(last(messages).groups[0].sample[0]).toMatchObject({
        status: 'unverified', amount: null, note: expect.stringContaining('每晚参考价 587 CNY'),
      })
      return publish({ ...trip, reply: '酒店价格待核实', blocks: [stayBlock] })
    })
    const result = await createAgent({ model })(input({ tools: [{ ...stay, execute }] }))
    expect(calculateBudget(result.page!)).toMatchObject({ totals: [], missing: ['酒店'] })
    expect(result.page!.blocks[0]).toMatchObject({ options: [{ quote: { amount: null, status: 'unverified' } }] })
  })

  it('允许根据查询结果自由选取地图点和时间轴，地点坐标来自实际查询', async () => {
    const geo: Tool = {
      name: 'travel_map_geocode', description: '地理编码', inputSchema: { type: 'object' },
      async execute() {
        return { coordinateSystem: 'WGS-84', places: [{ name: '杭州东', lat: 30.29, lng: 120.2 }] }
      },
    }
    const model = script(call(geo.name, { address: '杭州东' }), publish({
      ...trip, reply: '已标出抵达车站', blocks: [
        { id: 'arrival', type: 'timeline', title: '首日', items: [{ title: '抵达', time: '09:00', pointRef: 'q1.1' }] },
        { id: 'map', type: 'map', title: '行程地图', pointRefs: ['q1.1'] },
      ],
    }))
    const result = await createAgent({ model })(input({ tools: [geo] }))
    const point = { name: '杭州东', lat: 30.29, lng: 120.2, coordinateSystem: 'WGS-84' }
    expect(result.page!.blocks).toMatchObject([{ items: [{ point }] }, { points: [point] }])
  })

  it('并行调度，重复查询只执行一次，工具完成顺序不影响消息对应关系', async () => {
    const both = gate()
    const execute = vi.fn<Tool['execute']>(async data => {
      if (data.city === '南京') both.resolve()
      await both.promise
      return { hotels: [{ ...hotel, name: data.city + '店' }] }
    })
    const model = script([
      call(stay.name, args, 'first'), call(stay.name, { ...args, city: '南京' }, 'second'),
      call(stay.name, { stayNights: 2, checkInDate: day, city: '杭州' }, 'third'),
    ], messages => {
      const reports = messages.slice(-3)
      expect(reports[0]).toMatchObject({ role: 'tool', callId: 'first', content: expect.stringContaining('杭州店') })
      expect(reports[1]).toMatchObject({ role: 'tool', callId: 'second', content: expect.stringContaining('南京店') })
      expect(reports[2]).toMatchObject({ role: 'tool', callId: 'third', content: reports[0]!.content })
      return call('ask_user', { question: '想选哪个城市？' })
    })
    await createAgent({ model, parallelism: 2, toolTimeoutMs: 1000 })(input({ tools: [{ ...stay, execute }] }))
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('可对较长搜索结果取样、翻页并按名称搜索，不向模型传凭证或链接', async () => {
    const execute: Tool['execute'] = async () => ({
      hotels: Array.from({ length: 24 }, (_, i) => ({ ...hotel, id: String(i), name: '旅舍' + i })),
      password: 'sensitive',
    })
    const model = script(call(stay.name, args), messages => {
      expect(last(messages).count).toBe(24)
      expect(last(messages).groups[0].sample.length).toBeLessThan(24)
      expect(messages.at(-1)!.content).not.toMatch(/sensitive|example.test/)
      return call('review_results', { queryId: 'q1', keyword: '旅舍19' })
    }, messages => {
      const { items } = last(messages)
      expect(items).toMatchObject([{ ref: 'q1.20', title: '旅舍19' }])
      return publish({ ...trip, reply: '已添加酒店', blocks: [{ ...stayBlock, options: [{ id: 'A', ref: items[0].ref }] }] })
    })
    const result = await createAgent({ model })(input({ tools: [{ ...stay, execute }] }))
    expect(calculateBudget(result.page!).items[0]?.option).toBe('旅舍19')
  })

  it('基于原版局部修改，保留其余选中项和用户勾选，不修改传入对象', async () => {
    const previous: Page = {
      ...trip, blocks: [
        block as Extract<Page['blocks'][number], { type: 'text' }>,
        { id: 'pack', title: '行李', type: 'checklist', items: [{ id: 'coat', text: '外套', checked: true }] },
        { id: 'mode', title: '方案', type: 'choices', kind: 'plan', options: [{ id: 'x', title: '雨天' }, { id: 'y', title: '晴天' }], selectedId: 'y' },
      ],
    }
    const snapshot = structuredClone(previous)
    const model = script(publish({ reply: '换了下午的目的地，保留你已勾选的物品。', title: '杭州慢游',
      blocks: [{ ...block, text: '下午游灵隐寺' }, { id: 'pack', title: '行李', type: 'checklist',
        items: [{ id: 'coat', text: '外套' }, { id: 'umbrella', text: '雨伞' }] }],
    }))
    const result = await createAgent({ model })(input({ previous }))
    expect(previous).toEqual(snapshot)
    expect(result.page).toMatchObject({ title: '杭州慢游', blocks: [
      { text: '下午游灵隐寺' }, { items: [{ checked: true }, { checked: false }] }, { selectedId: 'y' },
    ] })
  })

  it('拒绝只改日期沿用旧车票，允许模型在同一轮纠正后再提交', async () => {
    const previous: Page = { ...trip, blocks: [
      { id: 'tea', type: 'text', title: '餐饮', text: '先吃午饭' },
      { id: 'rail', type: 'choices', kind: 'transport', title: '去程',
        options: [{ id: 'A', title: 'G1', departureAt: day + 'T10:00:00' }], selectedId: 'A' },
    ] }
    const patch = { startDate: '2027-01-09', endDate: '2027-01-11', reply: '已改期' }
    const model = script(publish(patch), messages => {
      expect(last(messages)).toMatchObject({ ok: false, reason: expect.stringContaining('rail') })
      return publish({ ...patch, reply: '已改期，原车票不适用。', removeBlockIds: ['rail'] })
    })
    const result = await createAgent({ model })(input({ previous }))
    expect(result.page).toMatchObject({ startDate: patch.startDate, blocks: [previous.blocks[0]] })
  })

  it('移除仍被日程引用的交通时，模型可以根据校验提示同时修订受影响的日程', async () => {
    const previous: Page = { ...trip, blocks: [
      { id: 'rail', type: 'choices', kind: 'transport', title: '去程',
        options: [{ id: 'A', title: 'G1', departureAt: day + 'T10:00:00' }], selectedId: 'A' },
      { id: 'first', type: 'timeline', title: '第一天', date: day, items: [
        { choiceId: 'rail', title: 'G1' }, { title: '游湖' },
      ] },
    ] }
    const patch = { reply: '去程改为自行安排', removeBlockIds: ['rail'] }
    const model = script(publish(patch), messages => {
      expect(last(messages)).toMatchObject({ ok: false, issues: [expect.stringContaining('items.0.choiceId')] })
      return publish({ ...patch, blocks: [
        { id: 'first', type: 'timeline', title: '第一天', date: day, items: [{ title: '游湖' }] },
      ] })
    })
    const result = await createAgent({ model })(input({ previous, message: '去程我自己订，请去掉高铁安排' }))
    expect(result.page!.blocks).toMatchObject([{ id: 'first', items: [{ title: '游湖' }] }])
    expect(previous.blocks).toHaveLength(2)
  })

  it('禁止手填供应商报价、伪造引用或在正文偷偷报价', async () => {
    const model = script(
      publish({ ...trip, reply: '完成', blocks: [stayBlock] }),
      publish({ ...trip, reply: '完成', blocks: [{ ...stayBlock, options: [{ id: 'A', quote: { amount: 5 } }] }] }),
      publish({ ...trip, reply: '报价 5 元', blocks: [block] }),
      publish({ ...trip, reply: '完成', blocks: [{ ...block, text: '酒店 ¥500' }] }),
    )
    await expect(createAgent({ model })(input())).rejects.toMatchObject({ code: 'AGENT_INVALID_OUTPUT' })
  })

  it('错误工具名、参数、未注册域名和异常都不能绕过校验或泄露上游信息', async () => {
    const execute = vi.fn<Tool['execute']>().mockRejectedValue(new Error('sensitive'))
    const model = script([
      call(stay.name, { ...args, url: 'https://example.test' }, 'a'), call(stay.name, {}, 'b'),
      call('arbitrary_tool', {}, 'c'), call(stay.name, args, 'd'),
    ], messages => {
      const results = messages.slice(-4)
      expect(results.every(item => JSON.parse(item.content).ok === false)).toBe(true)
      expect(results[3]!.content).not.toContain('sensitive')
      return publish({ ...trip, reply: '查询未返回结果', blocks: [{ ...block, text: '住宿待查' }] })
    })
    await createAgent({ model })(input({ tools: [{ ...stay, execute }] }))
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('模型或工具不响应时，取消也能立即终止', async () => {
    const controller = new AbortController()
    const pending = gate()
    const execute: Tool['execute'] = async () => {
      pending.resolve()
      return new Promise<never>(() => undefined)
    }
    const model = script(call(stay.name, args))
    const task = createAgent({ model })(input({ signal: controller.signal, tools: [{ ...stay, execute }] }))
    await pending.promise
    controller.abort(new Error('主动取消'))
    await expect(task).rejects.toThrow('主动取消')
    const never: ChatModel = { complete: async () => new Promise<never>(() => undefined) }
    await expect(createAgent({ model: never, timeoutMs: 10 })(input())).rejects.toMatchObject({ code: 'AGENT_LIMIT' })
  })

  it('诊断只包含注册过的工具名与字段路径，原始错误和模型输出不外泄', async () => {
    const onDiagnostic = vi.fn()
    const model = script(
      call('sensitive', { token: 'sensitive' }),
      publish({ ...trip, reply: 'sensitive', blocks: [{ ...block, text: 'sensitive ¥599' }] }),
      call('ask_user', { question: '如何安排？' }),
    )
    await createAgent({ model, onDiagnostic })(input())
    expect(JSON.stringify(onDiagnostic.mock.calls)).not.toContain('sensitive')
    expect(onDiagnostic.mock.calls[1]![0]).toMatchObject({
      event: 'invalid_output', tool: 'publish_page', issues: ['blocks.0.text/custom'],
    })
  })

  it('执行上限和工具名冲突均在无副作用情况下失败', async () => {
    const model = script(call(stay.name, args))
    await expect(createAgent({ model, maxRounds: 1 })(input())).rejects.toMatchObject({ code: 'AGENT_LIMIT' })
    await expect(createAgent({ model })(input({ tools: [{ ...stay, name: 'publish_page' }] })))
      .rejects.toMatchObject({ code: 'AGENT_INVALID_TOOLS' })
  })
})
