import { parseArgs } from 'node:util'
import { isAIConfigured } from '@travel/agent'
import { loadModelKey, settings, type Settings } from '@travel/config'
import { Store } from '@travel/store'
import { loadSources } from '@travel/worker'
import type { Tool } from '@travel/domain'
import { createProviders } from '@travel/providers'

type Row = Record<string, unknown>
type Status = '有数据' | '已连接' | '未验证' | '不可用' | '已停用'
type Finding = { status: Status; detail: string }
type Probe = {
  label: string
  sources: string[]
  tool: string
  args: Row
  inspect(data: Row): Finding
}

const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const failed = (detail: string): Finding => ({ status: '不可用', detail })
const invalid = () => failed('返回结构或日期与样例不符')
const hasPrice = (r: Row) =>
  r.priceComplete === true &&
  typeof r.totalPrice === 'number' &&
  Number.isFinite(r.totalPrice) &&
  r.totalPrice >= 0 &&
  typeof r.currency === 'string' &&
  /^[A-Z]{3}$/.test(r.currency)
const located = (r: Row) =>
  typeof r.lat === 'number' && Math.abs(r.lat) <= 90 && typeof r.lng === 'number' && Math.abs(r.lng) <= 180
const counted = (count: number, detail: string): Finding => ({
  status: count ? '有数据' : '未验证',
  detail: count ? detail : '请求完成，样例未返回有效数据',
})

function rail(source: 'rail12306' | 'tuniu', date: string): Probe {
  return {
    label: source === 'rail12306' ? '12306 直达' : '途牛火车',
    sources: [source],
    tool: 'travel_search_transport',
    args: {
      originCity: '上海',
      destination: '杭州',
      startDate: date,
      travelTypes: ['train'],
      sources: [source],
      oneWay: true,
      includeTransfers: false,
    },
    inspect(data) {
      const state = isRow(data.providerStatus) ? data.providerStatus[source] : null
      if (!isRow(state)) return invalid()
      if (state.configured === false) return failed('服务端未配置该来源')
      if (data.ok !== true || state.error || state.partialError)
        return failed('铁路查询失败，请检查来源服务或授权')
      if (!Array.isArray(data.outboundTrains)) return invalid()
      const rows = data.outboundTrains.filter(isRow)
      if (
        rows.length !== data.outboundTrains.length ||
        rows.some(
          (r) =>
            r.sourceId !== source ||
            typeof r.departureAt !== 'string' ||
            !r.departureAt.startsWith(date + 'T') ||
            !r.trainNumber,
        )
      )
        return invalid()
      const summary =
        isRow(data.summary) && isRow(data.summary.outboundTrains) ? data.summary.outboundTrains : {}
      const n = summary.count
      const count =
        typeof n === 'number' && Number.isSafeInteger(n) && n > rows.length ? '匹配 ' + n + ' 班，' : ''
      return counted(
        rows.length,
        count + '返回 ' + rows.length + ' 班，其中完整报价 ' + rows.filter(hasPrice).length + ' 班',
      )
    },
  }
}

function probes(date: string): Probe[] {
  return [
    rail('rail12306', date),
    {
      label: '道旅酒店',
      sources: ['dida'],
      tool: 'travel_search_stays',
      args: { city: '杭州', area: '西湖', checkInDate: date, stayNights: 2, size: 3 },
      inspect(data) {
        if (data.configured === false) return failed('服务端未配置道旅凭据')
        if (data.ok !== true || !Array.isArray(data.hotels)) return invalid()
        const hotels = data.hotels.filter(isRow)
        if (
          hotels.length !== data.hotels.length ||
          hotels.some((r) => !r.name || r.checkInDate !== date || r.stayNights !== 2)
        )
          return invalid()
        const total = hotels.filter(hasPrice).length
        return counted(
          hotels.length,
          '返回 ' + hotels.length + ' 家，指定日期两晚总价已核实 ' + total + ' 家',
        )
      },
    },
    {
      label: '飞猪地点',
      sources: ['flyai'],
      tool: 'travel_search_places',
      args: { city: '杭州', keyword: '西湖' },
      inspect(data) {
        if (data.ok !== true || !Array.isArray(data.places)) return invalid()
        const count = data.places.filter(isRow).filter(located).length
        return counted(count, '有坐标的地点 ' + count + ' 个')
      },
    },
    rail('tuniu', date),
    {
      label: '地图定位',
      sources: ['amap', 'mapkit', 'osm'],
      tool: 'travel_map_geocode',
      args: { city: '杭州', address: '杭州东站', provider: 'auto' },
      inspect(data) {
        if (data.ok !== true || !Array.isArray(data.places)) return invalid()
        const count = data.places.filter(isRow).filter(located).length
        const provider =
          data.provider === '高德'
            ? '高德'
            : data.provider === 'Apple MapKit'
              ? 'Apple MapKit'
              : data.provider === 'OpenStreetMap (Photon)'
                ? 'OpenStreetMap'
                : '地图服务'
        const system =
          data.coordinateSystem === 'GCJ-02'
            ? 'GCJ-02'
            : data.coordinateSystem === 'WGS-84'
              ? 'WGS-84'
              : '坐标系未标明'
        return counted(
          count,
          (data.fallbackFrom ? '已回退至' : '') + provider + '，' + count + ' 个坐标，' + system,
        )
      },
    },
    {
      label: 'Trip.com',
      sources: ['trip'],
      tool: 'travel_trip_discover',
      args: {},
      inspect(data) {
        if (!Array.isArray(data.tools)) return invalid()
        if (!data.tools.length && data.available === false)
          return { status: '已连接', detail: '未开放只读工具，未查询库存' }
        if (data.ok !== true || data.available !== true || !data.tools.length) return invalid()
        return { status: '已连接', detail: '发现 ' + data.tools.length + ' 个只读工具，未验证报价' }
      },
    },
  ]
}

// Treat all supplier fields, gateway responses, environment values and error messages as private.
// Only fixed labels, derived counts and the generated sample date are displayed.
function unavailable(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (isRow(error) && error.quota === true) return failed('已达到本地调用上限')
  if (/HTTP (401|403)\b/.test(message)) return failed('访问被拒绝，请检查凭据或网关授权')
  if (/HTTP 429\b/.test(message)) return failed('上游限流，请稍后复查')
  if (/HTTP 5\d\d\b/.test(message)) return failed('上游服务异常')
  if (error instanceof Error && error.name === 'TimeoutError') return failed('查询超时')
  return failed('查询失败，请检查网络、凭据和服务状态')
}

async function inspect(probe: Probe, tools: Tool[], signal: AbortSignal): Promise<Finding> {
  const tool = tools.find((t) => t.name === probe.tool)
  if (!tool) return failed('当前数据包未注册该工具')
  if (signal.aborted) return failed('已达自检时间上限')
  let stop!: () => void
  try {
    const timeout = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
    })
    const data = await Promise.race([tool.execute(probe.args, signal), timeout])
    if (!isRow(data) || typeof data.queriedAt !== 'string' || !Number.isFinite(Date.parse(data.queriedAt)))
      return invalid()
    return probe.inspect(data)
  } catch (error) {
    return signal.aborted ? failed('查询超时') : unavailable(error)
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

export async function diagnose(
  live: boolean,
  tools: Tool[] = createProviders(),
  now = Date.now(),
  timeoutMs = 45_000,
  active?: { overrides: string[]; disabled: string[] },
) {
  const env = process.env
  const remote = !!env.TRAVEL_MCP_BASE
  const present = (s?: string) => (s?.trim() ? '已设置' : '未设置')
  const state = (id: string, key?: string) =>
    active?.overrides.includes(id) ? '已由管理页覆盖' : present(key)
  const mode = remote ? '远程聚合网关，令牌' + present(env.TRAVEL_MCP_TOKEN) : '包内调用'
  const lines = [
    '旅笺数据源自检 · ' + mode + ' · 客户端注册 ' + tools.length + ' 个工具',
    '模型配置' +
      (isAIConfigured() ? '通过本地校验' : '缺失或无效') +
      '，密钥' +
      present(env.TRAVEL_AI_API_KEY) +
      '，未请求模型',
  ]
  if (!remote) {
    const route = (url?: string) => (url ? '远程' : '本地')
    lines.push(
      '铁路 ' +
        route(env.TRAVEL_12306_MCP_URL) +
        ' · OTA ' +
        route(env.TRAVEL_OTA_MCP_URL) +
        ' · 道旅 ' +
        route(env.TRAVEL_DIDA_MCP_URL),
    )
    lines.push(
      '本机凭据　道旅' +
        state('dida', env.DIDA_API_KEY) +
        ' · 飞猪' +
        state('flyai', env.FLYAI_API_KEY) +
        ' · 途牛' +
        state('tuniu', env.TUNIU_API_KEY) +
        ' · 高德' +
        state('amap', env.AMAP_API_KEY),
    )
  } else lines.push('供应商凭据由网关管理，本机无法确认。')
  if (!live) {
    lines.push(
      '离线检查未验证上游服务，仅核对进程配置，不读取管理页覆盖值。执行 pnpm run doctor --live 可实查公开样例，可能消耗供应商配额。',
    )
    return { lines, ok: tools.length > 0 }
  }
  const date = new Date(now + 8 * 3600_000 + 3 * 86400_000).toISOString().slice(0, 10)
  const checks = probes(date)
  const results: Finding[] = []
  const deadline = AbortSignal.timeout(timeoutMs)
  let next = 0
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < checks.length) {
        const index = next++
        if (checks[index].sources.every((id) => active?.disabled.includes(id))) {
          results[index] = { status: '已停用', detail: '管理页已停用该来源，未发起查询' }
          continue
        }
        results[index] = await inspect(
          checks[index],
          tools,
          AbortSignal.any([deadline, AbortSignal.timeout(22000)]),
        )
      }
    }),
  )
  lines.push('实查样例　北京时间 ' + date + ' 上海至杭州、杭州两晚及周边地点。未调用 Duffel。')
  checks.forEach(({ label }, i) => lines.push(label + '　[' + results[i].status + '] ' + results[i].detail))
  lines.push('只读查询只反映本次样例。无返回或服务未开放均不能推断售罄。')
  return { lines, ok: results.some((r) => r.status === '有数据') }
}

export async function diagnoseActive(store: Store, config: Settings) {
  const active = await loadSources(store, config.vault)
  return diagnose(true, active.tools, Date.now(), 45_000, active)
}

async function liveReport() {
  const config = settings()
  const store = await Store.open(config.database, config.base)
  try {
    return await diagnoseActive(store, config)
  } finally {
    await store.close()
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { live: { type: 'boolean', default: false } } })
    loadModelKey()
    const result = values.live ? await liveReport() : await diagnose(false)
    console.log(result.lines.join('\n'))
    if (!result.ok) process.exitCode = 1
  } catch {
    console.error('自检未启动。请核对数据库、凭据密钥、网关配置和用法 pnpm run doctor [--live]。')
    process.exitCode = 1
  }
}
