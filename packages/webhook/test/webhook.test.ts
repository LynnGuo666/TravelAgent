import { createHmac } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { createWebhook, verifyWebhook, type TerminalNotice } from '../src/index.js'

const env = {
  TRAVEL_WEBHOOK_URL: 'https://receiver.invalid/travel',
  TRAVEL_WEBHOOK_SECRET: 'synthetic-test-only-shared-secret',
}
const notice: TerminalNotice = {
  id: 'evt:task_c3df:1',
  taskId: 'task_c3df',
  tripId: 'tr_e2bb',
  status: 'needs_input',
  updatedAt: '2026-12-24T23:30:00.000Z',
}
const signal = new AbortController().signal

afterEach(() => vi.restoreAllMocks())

it('defaults to disabled and fails closed on incomplete or unsafe settings', () => {
  const transport = vi.fn<typeof fetch>()
  expect(createWebhook({}, transport)).toBeUndefined()
  expect(createWebhook({ TRAVEL_WEBHOOK_URL: '', TRAVEL_WEBHOOK_SECRET: ' ' }, transport)).toBeUndefined()
  expect(() => createWebhook({ TRAVEL_WEBHOOK_URL: env.TRAVEL_WEBHOOK_URL }, transport)).toThrow('请同时配置')
  expect(() => createWebhook({ TRAVEL_WEBHOOK_SECRET: env.TRAVEL_WEBHOOK_SECRET }, transport)).toThrow(
    '请同时配置',
  )
  for (const url of [
    'invalid',
    'ftp://localhost',
    'http://192.168.1.10',
    'http://127.0.0.1.invalid',
    'http://localhost.invalid',
    'http://[::]',
    'https://name:password@receiver.invalid',
    'https://receiver.invalid/?token=abc',
    'https://receiver.invalid/#x',
  ]) {
    expect(() => createWebhook({ ...env, TRAVEL_WEBHOOK_URL: url }, transport)).toThrow(
      /^回调地址需要使用 HTTPS/,
    )
  }
  for (const url of ['http://localhost:9999/', 'http://127.0.0.1', 'http://[::1]']) {
    expect(createWebhook({ ...env, TRAVEL_WEBHOOK_URL: url }, transport)).toBeTypeOf('function')
  }
  expect(transport).not.toHaveBeenCalled()
})

it.each(['completed', 'failed', 'cancelled', 'needs_input'] as const)(
  'only signs the five public fields for %s',
  async (status) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    const config = { ...env }
    const send = createWebhook(config, transport)!
    config.TRAVEL_WEBHOOK_URL = 'https://changed.invalid'
    const row = {
      ...notice,
      status,
      owner: 'PRIVATE',
      prompt: 'PRIVATE',
      shareURL: 'PRIVATE',
      toJSON: () => 'PRIVATE',
    }
    await send(row, signal)
    expect(transport).toHaveBeenCalledTimes(1)
    const [url, init] = transport.mock.calls[0]
    expect(url).toBe(env.TRAVEL_WEBHOOK_URL)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' })
    const headers = new Headers(init?.headers)
    const timestamp = headers.get('X-Travel-Timestamp')
    const expected = { ...notice, status }
    const body = JSON.stringify(expected)
    expect(init?.body).toBe(body)
    const digest = createHmac('sha256', env.TRAVEL_WEBHOOK_SECRET)
      .update(timestamp + '.' + body)
      .digest('hex')
    expect(Object.fromEntries(headers)).toEqual({
      'content-type': 'application/json',
      'x-travel-timestamp': expect.stringMatching(/^\d+$/),
      'x-travel-signature': 'v1=' + digest,
    })
    expect(verifyWebhook(Buffer.from(body), headers, env.TRAVEL_WEBHOOK_SECRET)).toEqual(expected)
  },
)

it('protects raw bytes and timestamp and rejects invalid payloads after authentication', () => {
  const verify = (body: string, age = 0, signed = body, override?: string) => {
    const timestamp = String(Math.floor(Date.now() / 1000) - age)
    const signature = createHmac('sha256', env.TRAVEL_WEBHOOK_SECRET)
      .update(timestamp + '.' + signed)
      .digest('hex')
    const headers = new Headers({
      'X-Travel-Timestamp': timestamp,
      'X-Travel-Signature': override ?? 'v1=' + signature,
    })
    return verifyWebhook(Buffer.from(body), headers, env.TRAVEL_WEBHOOK_SECRET)
  }
  const body = JSON.stringify(notice)
  expect(verify(body + ' ', 0, body)).toBeUndefined()
  expect(verify(body, 301)).toBeUndefined()
  expect(verify(body, -302)).toBeUndefined()
  expect(verify(body, 0, body, 'v1=bad')).toBeUndefined()
  expect(verify(body, 0, body, 'v1=' + '0'.repeat(64))).toBeUndefined()
  expect(verify('not-json')).toBeUndefined()
  expect(verify('{"status":"running"}')).toBeUndefined()
})

it('never attempts delivery with unknown status, nested IDs, URLs or invalid timestamps', async () => {
  const transport = vi.fn<typeof fetch>()
  const send = createWebhook(env, transport)!
  for (const bad of [
    { status: 'running' },
    { id: { token: 'PRIVATE' } },
    { tripId: 'https://private.invalid' },
    { updatedAt: 'invalid' },
  ]) {
    await expect(send({ ...notice, ...bad } as TerminalNotice, signal)).rejects.toThrow('回调事件格式无效')
  }
  expect(transport).not.toHaveBeenCalled()
})

it('reports sanitized failures once per call and discards response content', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('PRIVATE', { status: 307, statusText: 'PRIVATE' }))
    .mockResolvedValueOnce(new Response('PRIVATE', { status: 503, statusText: 'PRIVATE' }))
    .mockRejectedValueOnce(new Error('PRIVATE'))
  const send = createWebhook(env, transport)!
  await expect(send(notice, signal)).rejects.toThrow(/^回调失败（HTTP 307）。$/)
  await expect(send(notice, signal)).rejects.toThrow(/^回调失败（HTTP 503）。$/)
  await expect(send(notice, signal)).rejects.toThrow(/^回调请求失败。$/)
  expect(transport).toHaveBeenCalledTimes(3)
})

it('cancels pending requests on deadline or worker shutdown without forwarding abort reasons', async () => {
  const timeout = new AbortController()
  const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  const transport = vi.fn<typeof fetch>(
    (_, init) =>
      new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true })
      }),
  )
  const send = createWebhook(env, transport)!
  await expect(send(notice, AbortSignal.abort('PRIVATE'))).rejects.toThrow(/^回调已取消。$/)
  expect(transport).not.toHaveBeenCalled()
  const worker = new AbortController()
  const stopped = send(notice, worker.signal)
  worker.abort('PRIVATE')
  await expect(stopped).rejects.toThrow(/^回调已取消。$/)
  const slow = send(notice, signal)
  timeout.abort('PRIVATE')
  await expect(slow).rejects.toThrow(/^回调超时。$/)
  expect(spy).toHaveBeenCalledWith(8000)
  expect(transport).toHaveBeenCalledTimes(2)
})
