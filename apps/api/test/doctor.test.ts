import type { Tool } from '@travel/domain'
import { afterEach, expect, it, vi } from 'vitest'
import { diagnose } from '../src/doctor.js'

const now = Date.parse('2026-12-28T16:00:00Z')
const day = '2027-01-01'
const secret = 'DO_NOT_DISCLOSE'
const fake = (name: string, execute: Tool['execute']): Tool => ({
  name,
  execute,
  description: secret,
  inputSchema: {},
})
const response = (fields: Record<string, unknown>) => ({
  ok: true,
  queriedAt: new Date(now).toISOString(),
  ...fields,
})
afterEach(() => {
  vi.unstubAllEnvs()
})

it('离线模式不调用数据工具或模型，不显示远程网关与密钥', async () => {
  vi.stubEnv('TRAVEL_MCP_BASE', 'https://gateway.example/' + secret)
  vi.stubEnv('TRAVEL_MCP_TOKEN', secret)
  vi.stubEnv('TRAVEL_AI_BASE_URL', 'https://api.example/' + secret)
  vi.stubEnv('TRAVEL_AI_MODEL', secret)
  vi.stubEnv('TRAVEL_AI_API_KEY', secret)
  const run = vi.fn()
  const report = await diagnose(false, [fake('travel_search_places', run)])
  expect(report.ok).toBe(true)
  expect(run).not.toHaveBeenCalled()
  const text = report.lines.join('\n')
  expect(text).toContain('远程聚合网关')
  expect(text).toContain('模型配置通过本地校验')
  expect(text).toContain('离线检查未验证')
  expect(text).not.toMatch(/https|DO_NOT_DISCLOSE/)
})

it('按北京时间跨年计算样例日期，分开汇报直达班次、整段房价、地图与停服来源', async () => {
  const price = { priceComplete: true, totalPrice: 120, currency: 'CNY' }
  const calls: Record<string, unknown>[] = []
  const run = (name: string, resolve: (input: Record<string, unknown>) => unknown) =>
    fake(name, async (input) => {
      calls.push(input)
      return resolve(input)
    })
  const report = await diagnose(
    true,
    [
      run('travel_search_transport', (args) => {
        const source = (args.sources as string[])[0]
        if (source === 'tuniu')
          return response({ ok: false, providerStatus: { tuniu: { configured: false } } })
        return response({
          providerStatus: { rail12306: { configured: true } },
          summary: { outboundTrains: { count: 120 } },
          outboundTrains: [
            { sourceId: source, departureAt: day + 'T09:00:00', trainNumber: 'G99', ...price },
          ],
        })
      }),
      run('travel_search_stays', () =>
        response({
          hotels: [
            { name: secret, checkInDate: day, stayNights: 2, ...price },
            { name: secret, checkInDate: day, stayNights: 2, nightlyPrice: 90 },
          ],
        }),
      ),
      run('travel_search_places', () =>
        response({
          places: [
            { lat: 30, lng: 120 },
            { lat: 100, lng: 200 },
          ],
        }),
      ),
      run('travel_map_geocode', () =>
        response({
          places: [{ lat: 30, lng: 120 }],
          coordinateSystem: 'WGS-84',
          provider: 'OpenStreetMap (Photon)',
          fallbackFrom: secret,
        }),
      ),
      run('travel_trip_discover', () =>
        response({ ok: false, available: false, tools: [], warnings: [secret] }),
      ),
      fake('travel_trip_search', vi.fn()),
    ],
    now,
  )
  expect(report.ok).toBe(true)
  expect(calls).toHaveLength(6)
  expect(calls.filter((arg) => arg.travelTypes)).toEqual(
    ['rail12306', 'tuniu'].map((source) => ({
      startDate: day,
      originCity: '上海',
      destination: '杭州',
      travelTypes: ['train'],
      sources: [source],
      oneWay: true,
      includeTransfers: false,
    })),
  )
  const text = report.lines.join('\n')
  expect(text).toContain('匹配 120 班，返回 1 班，其中完整报价 1 班')
  expect(text).toContain('两晚总价已核实 1 家')
  expect(text).toContain('有坐标的地点 1 个')
  expect(text).toContain('已回退至OpenStreetMap，1 个坐标，WGS-84')
  expect(text).toContain('途牛火车　[不可用] 服务端未配置该来源')
  expect(text).toContain('Trip.com　[已连接] 未开放只读工具，未查询库存')
  expect(text).not.toContain(secret)
})

it('拒绝没有查询时刻、日期错位和来源错误的返回，屏蔽供应商错误文本', async () => {
  const report = await diagnose(
    true,
    [
      fake('travel_search_transport', async () =>
        response({
          providerStatus: { rail12306: {}, tuniu: {} },
          outboundTrains: [{ sourceId: 'other', trainNumber: secret, departureAt: day + 'T09:00' }],
        }),
      ),
      fake('travel_search_stays', async () =>
        response({ hotels: [{ name: secret, checkInDate: '2027-02-01', stayNights: 2 }] }),
      ),
      fake('travel_search_places', async () => ({ ok: true, places: [{ lat: 20, lng: 110 }] })),
      fake('travel_map_geocode', async () => {
        throw new Error('HTTP 403 https://gateway.example/' + secret)
      }),
      fake('travel_trip_discover', async () => response({ available: true, tools: [{ name: secret }] })),
    ],
    now,
  )
  expect(report.ok).toBe(false)
  const text = report.lines.join('\n')
  expect(text.match(/返回结构或日期与样例不符/g)).toHaveLength(4)
  expect(text).toContain('访问被拒绝')
  expect(text).toContain('发现 1 个只读工具，未验证报价')
  expect(text).not.toMatch(/https|DO_NOT_DISCLOSE/)
})

it('客户端不响应取消时整个检测仍能及时结束', async () => {
  const never = vi.fn(async () => new Promise(() => {}))
  const report = await diagnose(true, [fake('travel_search_transport', never)], now, 15)
  expect(report.ok).toBe(false)
  expect(report.lines.join('\n')).toContain('查询超时')
  expect(report.lines.join('\n')).toContain('当前数据包未注册该工具')
})

it('实查采用管理页配置，停用的来源不会被探测，也不计入查询失败', async () => {
  vi.stubEnv('TRAVEL_MCP_BASE', '')
  vi.stubEnv('DIDA_API_KEY', secret)
  const run = vi.fn()
  const { lines, ok } = await diagnose(
    true,
    [fake('travel_search_transport', run), fake('travel_search_stays', run)],
    now,
    1000,
    {
      overrides: ['dida'],
      disabled: ['dida', 'flyai', 'tuniu', 'trip', 'mapkit', 'amap', 'osm', 'rail12306'],
    },
  )
  expect(run).not.toHaveBeenCalled()
  expect(ok).toBe(false)
  expect(lines.filter((x) => x.includes('[已停用]'))).toHaveLength(6)
  expect(lines.join('\n')).toContain('道旅已由管理页覆盖')
  expect(lines.join('\n')).not.toContain(secret)
})
