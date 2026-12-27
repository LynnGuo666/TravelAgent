import { Hono } from 'hono'
import { z } from 'zod'
import { isAIConfigured } from '@travel/agent'
import type { Settings } from '@travel/config'
import {
  type AdminOverview,
  type CredentialId,
  sourceIds,
  credentialIds,
  SourcePolicySchema,
} from '@travel/domain'
import { mapkitAvailable } from '@travel/providers'
import { ServiceError, type Store } from '@travel/store'
import { authentication } from './auth.js'
import { body } from './body.js'
import { diagnoseActive } from './doctor.js'

const update = z.strictObject({
  revision: z.number().int().nonnegative().max(2147483646),
  policy: SourcePolicySchema,
  credentials: z
    .partialRecord(
      z.enum(credentialIds),
      z
        .string()
        .trim()
        .min(1)
        .max(512)
        .regex(/^[\x21-\x7E]+$/)
        .nullable(),
    )
    .optional(),
})
const names: Record<(typeof sourceIds)[number], [string, string]> = {
  rail12306: ['12306', '查直达和中转车次、席别、余票与票价。'],
  dida: ['道旅', '按入住日期查询酒店与整段住宿价格。'],
  flyai: ['飞猪', '查询地点、交通和门票。没有密钥时使用试用额度。'],
  tuniu: ['途牛', '查询机票、火车票与门票，需配置密钥。'],
  amap: ['高德地图', '地点、坐标与路线。公交换乘方案和驾车途经点需要高德密钥。'],
  duffel: ['Duffel', '航班查询可能收费。需在服务端单独启用并在查询中指定。'],
  mapkit: ['Apple MapKit', '需可用的 macOS 地图服务。'],
  osm: ['OpenStreetMap', '提供公开地点搜索、路线与可选的单点地址反查。'],
  trip: ['Trip.com', '仅使用已开放的只读工具，连接成功不代表有库存。'],
}
const envNames: Record<CredentialId, string> = {
  dida: 'DIDA_API_KEY',
  flyai: 'FLYAI_API_KEY',
  amap: 'AMAP_API_KEY',
  duffel: 'DUFFEL_API_KEY',
  tuniu: 'TUNIU_API_KEY',
}
const remote = () => !!process.env.TRAVEL_MCP_BASE

async function overview(store: Store, config: Settings): Promise<AdminOverview> {
  const { revision, policy, sealed } = await store.management.sources()
  const gateway = remote()
  const credentials = gateway ? {} : config.vault.open(sealed)
  return {
    revision,
    policy,
    ...(await store.management.overview()),
    aiConfigured: isAIConfigured(),
    remote: gateway,
    canSaveCredentials: !gateway && config.vault.enabled,
    providers: sourceIds.map((id) => {
      const [label, summary] = names[id]
      let description = summary
      if (!gateway && id === 'mapkit' && !mapkitAvailable())
        description = '本机未安装地图助手，查询时会跳过。可在 macOS 上构建后启用。'
      if (!gateway && id === 'osm' && !process.env.TRAVEL_NOMINATIM_URL?.trim())
        description = '提供公开地点搜索与路线。地址反查未启用，需在服务端配置 TRAVEL_NOMINATIM_URL。'
      if (!gateway && id === 'duffel' && process.env.TRAVEL_ENABLE_DUFFEL !== '1')
        description = '服务端已关闭付费查询。仅打开此开关或保存密钥都不会产生调用。'
      const keySupported = Object.hasOwn(envNames, id)
      const credential = gateway
        ? 'remote'
        : !keySupported
          ? 'none'
          : credentials[id]
            ? 'override'
            : process.env[envNames[id as CredentialId]]?.trim()
              ? 'environment'
              : 'missing'
      return { id, label, description, enabled: !policy.disabled.includes(id), keySupported, credential }
    }),
  }
}

export function adminApi(store: Store, config: Settings) {
  const app = new Hono()
  const login = authentication(config, 'admin')
  app.use('*', async (c, next) => {
    if (!config.adminKey) throw new ServiceError(404, 'NOT_FOUND', '管理功能未开启。')
    if (c.req.header('Authorization') !== undefined || c.req.header('X-Trip-Token') !== undefined)
      throw new ServiceError(401, 'LOGIN', '请单独登录管理后台。')
    await next()
  })
  app.post('/session', async (c) => {
    const { key } = await body(c, z.strictObject({ key: z.string().min(1).max(1024) }))
    login.login(c, key)
    return c.json({ ok: true })
  })
  app.delete('/session', (c) => {
    login.logout(c)
    return c.json({ ok: true })
  })
  app.use('*', async (c, next) => {
    if (!login.actor(c)) throw new ServiceError(401, 'LOGIN', '请先登录管理后台。')
    await next()
  })
  app.get('/', async (c) => c.json(await overview(store, config)))
  app.put('/sources', async (c) => {
    if (remote()) throw new ServiceError(409, 'GATEWAY', '请在远程网关管理数据源。')
    const { revision, policy, credentials } = await body(c, update)
    const current = await store.management.sources()
    if (revision !== current.revision)
      throw new ServiceError(409, 'CONFLICT', '来源设置已更新，请刷新后重试。')
    let sealed = current.sealed
    if (credentials && Object.keys(credentials).length) {
      if (!config.vault.enabled) throw new ServiceError(422, 'VAULT', '服务端未启用凭据保管。')
      const next = config.vault.open(sealed)
      for (const [key, value] of Object.entries(credentials)) {
        if (value === null) delete next[key]
        else next[key] = value
      }
      sealed = config.vault.seal(next)
    }
    await store.management.saveSources({ revision, policy, sealed })
    return c.json(await overview(store, config))
  })
  let running = false
  let nextAllowed = 0
  app.post('/diagnostics', async (c) => {
    const { extended } = await body(c, z.strictObject({ extended: z.boolean().optional() }))
    if (running || Date.now() < nextAllowed)
      throw new ServiceError(429, 'SLOW_DOWN', '已有自检在运行或刚刚完成，请稍后再试。')
    running = true
    nextAllowed = Date.now() + 30_000
    try {
      return c.json(await diagnoseActive(store, config, extended))
    } finally {
      running = false
    }
  })
  return app
}
