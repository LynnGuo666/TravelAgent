import { expect, it, vi } from 'vitest'
import { getBotConfig, startBot } from '../src/feishu.js'

const fake = vi.hoisted(() => ({
  events: {} as Record<string, (event: object) => Promise<void>>,
  send: vi.fn().mockResolvedValue({ code: 0 }),
  start: vi.fn(),
  close: vi.fn(),
}))

// No connection, token exchange, or message delivery to a real app.
vi.mock('@larksuiteoapi/node-sdk', () => ({
  LoggerLevel: { fatal: 0 },
  Client: class { im = { v1: { message: { reply: fake.send } } } },
  WSClient: class { start = fake.start; close = fake.close },
  EventDispatcher: class {
    register(events: typeof fake.events) { fake.events = events; return this }
  },
}))

it('fails closed on missing app secrets and malformed allowlists', () => {
  expect(() => getBotConfig({})).toThrow('FEISHU_APP_ID')
  expect(() => getBotConfig({
    FEISHU_APP_ID: 'fixture', FEISHU_APP_SECRET: 'fixture', TRAVEL_API_KEY: 'test',
    FEISHU_ALLOW_OPEN_IDS: ', ,',
  })).toThrow('FEISHU_ALLOW_OPEN_IDS')
})

it('starts the official SDK adapter and replies only in the authenticated private chat', async () => {
  vi.useFakeTimers()
  const request = vi.fn().mockImplementation(async () => Response.json({
    id: 'job', tripId: 'trip', status: 'completed', reply: '去南京', url: 'https://page.invalid/t/trip?k=private',
  }))
  vi.stubGlobal('fetch', request)
  const close = await startBot({
    FEISHU_APP_ID: 'fixture', FEISHU_APP_SECRET: 'fixture', TRAVEL_API_KEY: 'test',
    TRAVEL_BOT_DB: ':memory:', FEISHU_ALLOW_OPEN_IDS: 'test, other',
  })
  try {
    expect(fake.start).toHaveBeenCalledOnce()
    const send = (open_id: string, chat_type: string) => fake.events['im.message.receive_v1']({
      app_id: 'fixture', tenant_key: 'tenant',
      sender: { sender_type: 'user', sender_id: { open_id } },
      message: {
        chat_type, chat_id: 'chat', message_id: 'm1_' + open_id + chat_type,
        message_type: 'text', content: '{"text":"南京"}',
      },
    })
    await send('test', 'group')
    await send('stranger', 'p2p')
    await send('test', 'p2p')
    await vi.advanceTimersByTimeAsync(1500)
    expect(request).toHaveBeenCalledOnce()
    expect(request.mock.calls[0][1].headers.get('x-travel-user')).toMatch(/^fs_[0-9a-f]{40}$/)
    expect(fake.send).toHaveBeenCalledOnce()
    expect(fake.send.mock.calls[0][0]).toMatchObject({
      path: { message_id: 'm1_testp2p' },
      data: { msg_type: 'text', uuid: expect.stringMatching(/^[0-9a-f]{32}$/) },
    })
    expect(JSON.parse(fake.send.mock.calls[0][0].data.content).text).toContain('?k=private')
  } finally {
    await close()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
  expect(fake.close).toHaveBeenCalledOnce()
})
