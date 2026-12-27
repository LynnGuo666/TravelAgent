import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { settings } from '@travel/config'
import { defaultSourcePolicy, sourceIds } from '@travel/domain'
import { Store } from '@travel/store'
import { createApi } from '../src/index.js'

const secret = 'private-data-for-testing'
const config = settings({
  TRAVEL_API_KEY: 'a'.repeat(32),
  TRAVEL_WEB_PASSWORD: 'private-browser',
  TRAVEL_ADMIN_PASSWORD: 'independent-' + secret,
  TRAVEL_CREDENTIAL_KEY: 'fc'.repeat(32),
  TRAVEL_PUBLIC_URL: 'https://trips.example',
})
let db: Store
let app: ReturnType<typeof createApi>
const call = (path = '', method = 'GET', data?: unknown, cookie = '', headers: Record<string, string> = {}) =>
  app.request(config.base + '/v1' + path, {
    method,
    headers: { 'Content-Type': 'application/json', cookie, ...headers },
    body: JSON.stringify(data),
  })
async function login() {
  const response = await call('/admin/session', 'POST', { key: config.adminKey })
  expect(response.status).toBe(200)
  const raw = response.headers.get('set-cookie')!
  expect(raw).toContain('Secure')
  expect(raw).toContain('HttpOnly')
  expect(raw).toContain('SameSite=Strict')
  expect(raw).toContain('Max-Age=28800')
  expect(raw).not.toContain(secret)
  return raw.split(';')[0]
}
beforeEach(async () => {
  vi.stubEnv('TRAVEL_MCP_BASE', '')
  vi.stubEnv('DIDA_API_KEY', secret)
  db = await Store.open(':memory:', config.base)
  app = createApi(db, config, { serveWeb: false })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await db.close()
})
it('默认关闭管理入口，本机浏览器也无法隐式进入', async () => {
  app = createApi(db, settings({}), { serveWeb: false })
  expect((await app.request('/v1/admin')).status).toBe(404)
  expect((await app.request('/v1/admin/session', { method: 'POST' })).status).toBe(404)
  expect((await app.request('/v1/trips')).status).toBe(200)
})
it('单独显示地址反查的配置缺口，不披露服务器地址', async () => {
  const cookie = await login()
  const read = async () => (await call('/admin', 'GET', undefined, cookie)).text()
  vi.stubEnv('TRAVEL_NOMINATIM_URL', '')
  expect(await read()).toContain('地址反查未启用')
  vi.stubEnv('TRAVEL_NOMINATIM_URL', 'https://geo.example.test/internal')
  const configured = await read()
  expect(configured).not.toContain('地址反查未启用')
  expect(configured).not.toContain('geo.example.test')
})
it('管理会话与行程、服务和网页登录隔离，不回传私人行程', async () => {
  expect((await call('/admin')).status).toBe(401)
  expect((await call('/admin/session', 'POST', { key: config.apiKey })).status).toBe(401)
  expect(
    (
      await call('/admin/session', 'POST', { key: config.adminKey }, '', {
        Origin: 'https://untrusted.example',
      })
    ).status,
  ).toBe(403)
  const web = await call('/session', 'POST', { key: config.webKey })
  expect((await call('/admin', 'GET', undefined, web.headers.get('set-cookie')!.split(';')[0])).status).toBe(
    401,
  )
  const cookie = await login()
  expect((await call('/trips', 'GET', undefined, cookie)).status).toBe(401)
  const task = await db.jobs.submit({ owner: secret }, { message: secret })
  const forbidden: Record<string, string>[] = [
    { Authorization: 'Bearer ' + config.apiKey },
    { 'X-Trip-Token': new URL(task.url).searchParams.get('k')! },
  ]
  for (const headers of forbidden) {
    expect((await call('/admin', 'GET', undefined, cookie, headers)).status).toBe(401)
  }
  const res = await call('/admin', 'GET', undefined, cookie)
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  const snapshot = await res.text()
  expect(snapshot).not.toContain(secret)
  expect(snapshot).not.toContain(task.tripId)
  expect(snapshot).not.toContain(task.id)
  expect(JSON.parse(snapshot)).toMatchObject({
    stats: { trips: 1, queued: 1 },
    recent: [{ status: 'queued' }],
  })
  const logout = await call('/admin/session', 'DELETE', undefined, cookie)
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
})
it('独立限速登录，不影响普通网页会话', async () => {
  for (let i = 0; i < 12; i++) expect((await call('/admin/session', 'POST', { key: 'bad' })).status).toBe(401)
  expect((await call('/admin/session', 'POST', { key: config.adminKey })).status).toBe(429)
  expect((await call('/session', 'POST', { key: config.webKey })).status).toBe(200)
})
it('凭据只写入密文，支持单项恢复环境值，并拦截过期或无效数据', async () => {
  const cookie = await login()
  const policy = { ...defaultSourcePolicy, disabled: ['rail12306'] }
  const save = (input: unknown) => call('/admin/sources', 'PUT', input, cookie)
  for (const credentials of [{ badKey: secret }, { dida: 'a b' }, { dida: '' }, { dida: 'x'.repeat(513) }]) {
    const invalid = await save({ revision: 0, policy, credentials })
    expect(invalid.status).toBe(422)
    expect(await invalid.text()).not.toContain(secret)
  }
  expect((await save({ revision: 0, policy: { ...policy, disabled: ['unknown'] } })).status).toBe(422)
  const response = await save({ revision: 0, policy, credentials: { dida: 'new-' + secret, flyai: secret } })
  const text = await response.text()
  expect(response.status).toBe(200)
  expect(text).not.toContain(secret)
  expect(JSON.parse(text)).toMatchObject({
    revision: 1,
    policy,
    providers: expect.arrayContaining([
      expect.objectContaining({ id: 'rail12306', enabled: false }),
      expect.objectContaining({ id: 'dida', credential: 'override' }),
    ]),
  })
  const saved = await db.management.sources()
  expect(saved.sealed).not.toContain(secret)
  expect(config.vault.open(saved.sealed)).toEqual({ dida: 'new-' + secret, flyai: secret })
  expect((await save({ revision: 0, policy, credentials: { dida: null } })).status).toBe(409)
  const cleared = await save({ revision: 1, policy, credentials: { dida: null } })
  expect(await cleared.json()).toMatchObject({
    revision: 2,
    providers: expect.arrayContaining([expect.objectContaining({ id: 'dida', credential: 'environment' })]),
  })
  expect(config.vault.open((await db.management.sources()).sealed)).toEqual({ flyai: secret })
})
it('无凭据密钥可保存策略，远程网关拒绝本地修改', async () => {
  app = createApi(db, { ...config, vault: settings({}).vault }, { serveWeb: false })
  const cookie = await login()
  const input = { revision: 0, policy: defaultSourcePolicy }
  expect(
    (await call('/admin/sources', 'PUT', { ...input, credentials: { dida: secret } }, cookie)).status,
  ).toBe(422)
  expect((await call('/admin/sources', 'PUT', input, cookie)).status).toBe(200)
  vi.stubEnv('TRAVEL_MCP_BASE', 'https://gateway.invalid/' + secret)
  const response = await call('/admin', 'GET', undefined, cookie)
  const text = await response.text()
  expect(text).not.toContain(secret)
  expect(JSON.parse(text)).toMatchObject({ canSaveCredentials: false, remote: true })
  expect((await call('/admin/sources', 'PUT', { ...input, revision: 1 }, cookie)).status).toBe(409)
})
it.each([false, true])('只读自检拒绝自定义参数，不探测停用项并限制频率（扩展 %s）', async (extended) => {
  const cookie = await login()
  const input = { revision: 0, policy: { ...defaultSourcePolicy, disabled: [...sourceIds] } }
  expect((await call('/admin/sources', 'PUT', input, cookie)).status).toBe(200)
  expect((await call('/admin/diagnostics', 'POST', { url: secret }, cookie)).status).toBe(422)
  const report = await call('/admin/diagnostics', 'POST', extended ? { extended } : {}, cookie)
  expect(report.status).toBe(200)
  const text = await report.text()
  expect(text).not.toContain(secret)
  expect(text.match(/已停用该来源/g)).toHaveLength(extended ? 12 : 6)
  expect((await db.management.overview()).usage).toEqual([])
  expect((await call('/admin/diagnostics', 'POST', {}, cookie)).status).toBe(429)
})
