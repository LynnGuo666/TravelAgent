import { afterEach, beforeEach, expect, it } from 'vitest'
import { settings } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker } from '@travel/worker'
import { TravelClient } from '@travel/sdk'
import { convertLegacyTrip } from '@travel/legacy'
import { fixture } from '../../../packages/legacy/test/fixture.js'
import { createApi } from '../src/index.js'

const key = 'a'.repeat(32)
const config = settings({
  TRAVEL_API_KEY: key,
  TRAVEL_WEB_PASSWORD: 'browser-only',
  TRAVEL_PUBLIC_URL: 'https://plans.example',
})
let store: Store
let api: ReturnType<typeof createApi>
let client: TravelClient
const request: typeof fetch = async (url, init) => api.fetch(new Request(url, init))
function sdk(extra: { userId: string; apiKey: string } | { tripToken: string }) {
  return new TravelClient({ baseUrl: config.base, fetchImpl: request, ...extra })
}
beforeEach(async () => {
  store = await Store.open(':memory:', config.base)
  api = createApi(store, config, { eventPollMs: 5, serveWeb: false, aiConfigured: true })
  client = sdk({ apiKey: key, userId: 'u1' })
})
afterEach(() => store.close())

it('后台追问、原链接续聊、实时更新、修改与版本恢复', async () => {
  const worker = createWorker(store, {
    tools: [],
    run: async (input) => {
      if (input.history.length === 0) return { reply: '几位同行？', page: null }
      expect(input.preferences.originCity).toBe('上海')
      expect(input.history[0].content).toBe('杭州两日')
      return {
        reply: '已安排',
        page: {
          title: '杭州',
          blocks: [
            { type: 'checklist', title: '准备', id: 'a', items: [{ id: '1', text: '带伞', checked: false }] },
          ],
        },
      }
    },
  })
  await client.setPreferences({ originCity: '上海' })
  const task = await client.createTask({ message: '杭州两日' })
  expect(task.status).toBe('queued')
  const events = []
  for await (const e of client.taskEvents(task.id)) {
    events.push(e.task.status)
    if (e.seq === 1) await worker.once()
  }
  expect(events).toEqual(['queued', 'running', 'needs_input'])
  const input = { message: '两位', revision: 0 }
  const retry = { idempotencyKey: 'request-2' }
  const b = await client.sendMessage(task.tripId, input, retry)
  expect(b.url).toBe(task.url)
  await expect(client.sendMessage(task.tripId, input)).rejects.toMatchObject({ status: 409 })
  await worker.once()
  expect((await client.sendMessage(task.tripId, input, retry)).status).toBe('completed')
  const trip = await client.getTrip(task.tripId)
  expect(trip.messages).toHaveLength(4)
  expect(trip.revision).toBe(1)
  const link = sdk({ tripToken: new URL(b.url).searchParams.get('k')! })
  const checked = await link.applyAction(trip.id, {
    revision: 1,
    action: { type: 'check', blockId: 'a', itemId: '1', checked: true },
  })
  expect(checked.page!.blocks[0]).toMatchObject({ items: [{ checked: true }] })
  expect((await link.listVersions(trip.id)).versions).toHaveLength(2)
  expect((await client.getVersion(trip.id, 1)).page).toEqual(trip.page)
  expect((await client.restoreVersion(trip.id, { revision: 2, targetRevision: 1 })).page).toEqual(trip.page)
  await expect(link.listTrips()).rejects.toMatchObject({ status: 401 })
  await expect(link.getPreferences()).rejects.toMatchObject({ status: 401 })
  await expect(sdk({ userId: 'u2', apiKey: key }).getTrip(trip.id)).rejects.toMatchObject({ status: 404 })
  expect((await client.listTrips()).trips[0].revision).toBe(3)
})

it('拒绝越权写入和错误字段，旧链接迁移后可查询和确认', async () => {
  await store.importTrip('u1', convertLegacyTrip(fixture))
  const link = sdk({ tripToken: fixture.token })
  const old = await link.getTrip(fixture.id)
  expect(old.url).toBe(config.base + '/t/' + fixture.id + '?k=' + fixture.token)
  await expect(
    link.applyAction(old.id, {
      revision: old.revision,
      action: { type: 'select', blockId: 'bad', optionId: 'bad' },
    }),
  ).rejects.toMatchObject({ status: 422 })
  expect(
    (await link.applyAction(old.id, { revision: old.revision, action: { type: 'confirm' } })).confirmed,
  ).toBe(true)
  await expect(sdk({ tripToken: fixture.token + 'x' }).getTrip(old.id)).rejects.toMatchObject({ status: 404 })
  await expect(client.createTask({ message: '杭州', typo: true } as never)).rejects.toMatchObject({
    status: 422,
  })
  await expect(client.createTask({ message: 'x'.repeat(66000) })).rejects.toMatchObject({ status: 413 })
  const t = await client.createTask({ message: '停止' })
  await expect(sdk({ userId: 'u2', apiKey: key }).cancelTask(t.id)).rejects.toMatchObject({ status: 404 })
  expect((await client.cancelTask(t.id)).status).toBe('cancelled')
})

it('网页登录与注销不暴露服务密钥，跨站请求受限', async () => {
  const headers = { 'content-type': 'application/json' }
  const session = { method: 'POST', body: JSON.stringify({ key: 'browser-only' }), headers }
  const login = config.base + '/v1/session'
  const trips = config.base + '/v1/trips'
  expect((await request(trips)).status).toBe(401)
  expect(
    (await request(login, { ...session, headers: { ...headers, Origin: 'https://untrusted.example' } }))
      .status,
  ).toBe(403)
  const reply = await request(login, session)
  const auth = reply.headers.get('set-cookie')!
  expect(auth).toContain('Secure')
  expect(auth).toContain('HttpOnly')
  expect(auth).not.toContain(key)
  const cookie = auth.split(';')[0]!
  expect((await request(trips, { headers: { cookie } })).status).toBe(200)
  expect(
    (await request(login, { method: 'DELETE', headers: { cookie } })).headers.get('set-cookie'),
  ).toContain('Max-Age=0')
  expect((await request(trips, { headers: { Authorization: 'Bearer browser-only' } })).status).toBe(401)
})
it('本机会话的历史隔离，拒绝非回环主机', async () => {
  api = createApi(store, settings({}), { serveWeb: false })
  expect((await request(config.base + '/v1/config')).status).toBe(403)
  const addr = 'http://127.0.0.1:4180/v1/'
  const init = await request(addr + 'config')
  const cookie = init.headers.get('set-cookie')!.split(';')[0]
  const response = await request(addr + 'tasks', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ message: '示例', demo: true }),
  })
  expect(response.status).toBe(202)
  expect((await (await request(addr + 'trips', { headers: { cookie } })).json()).trips).toHaveLength(1)
  expect((await (await request(addr + 'trips')).json()).trips).toHaveLength(0)
})
