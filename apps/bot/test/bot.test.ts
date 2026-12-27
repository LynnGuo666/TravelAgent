import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { TravelClient, type Task } from '@travel/sdk'
import { BotStore, parseFeishu, TravelBot, type Reply } from '../src/index.js'

function message(id: string, text: string, who = 'me') {
  return {
    app_id: 'app',
    sender: { sender_type: 'user', tenant_key: 't', sender_id: { open_id: who } },
    message: {
      message_id: id, chat_id: 'p2p_' + who, chat_type: 'p2p',
      message_type: 'text', content: JSON.stringify({ text }),
    },
  }
}

function task(id: string, status: Task['status'], reply?: string): Task {
  return {
    id, tripId: 'trip_' + id, url: 'https://page.invalid/t/' + id + '?k=private',
    status, progress: '正在查询', reply, createdAt: '', updatedAt: '',
  }
}

type RequestInfo = { path: string; owner: string; body: unknown; key: string | null }

function fixture(
  handle: (info: RequestInfo) => object,
  send?: (reply: Reply) => Promise<void>,
  filename = ':memory:',
) {
  const log: RequestInfo[] = []
  const replies: Reply[] = []
  const warnings: string[] = []

  function open() {
    return new TravelBot({
      appId: 'app', store: new BotStore(filename),
      send: async r => { replies.push(r); await send?.(r) },
      warn: s => { warnings.push(s) },
      client: actor => new TravelClient({
        baseUrl: 'http://127.0.0.1:4180', apiKey: 'test', userId: actor,
        fetchImpl: async (url, init) => {
          const headers = new Headers(init?.headers)
          const info = {
            path: new URL(String(url)).pathname, owner: headers.get('x-travel-user')!,
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
            key: headers.get('idempotency-key'),
          }
          log.push(info)
          const result = handle(info)
          return result instanceof Response ? result : Response.json(result)
        },
      }),
    })
  }

  return { open, replies, log, warnings }
}

describe('Feishu private chat', () => {
  it('accepts only authorized direct messages and scopes by tenant, account and conversation', () => {
    const first = message('x', '新行程：去北京')
    expect(parseFeishu('app', first)).toMatchObject({ command: 'new', text: '去北京' })
    expect(parseFeishu('other', first)).toBeNull()
    expect(parseFeishu('app', first, new Set(['other']))).toBeNull()
    for (const override of [
      { chat_type: 'group' }, { message_type: 'image' }, { content: 'malformed' }, { content: '{"text":" "}' },
    ]) expect(parseFeishu('app', { ...first, message: { ...first.message, ...override } })).toBeNull()
    const stranger = { ...first, sender: { ...first.sender, tenant_key: 'other' } }
    expect(parseFeishu('app', first)?.actor).not.toBe(parseFeishu('app', stranger)?.actor)
    expect(parseFeishu('app', { ...first, sender: { ...first.sender, sender_type: 'app' } })).toBeNull()
  })

  it('deduplicates incoming events, survives restart, retries the same reply UUID and never resubmits', async () => {
    const filename = join(mkdtempSync(join(tmpdir(), 'travel-bot-')), 'state.sqlite')
    let delivered = false
    const { open, replies, log } = fixture(
      req => req.path === '/v1/tasks' ? task('a', 'queued') : task('a', 'completed', '行程出炉'),
      async r => {
        if (r.text.startsWith('行程出炉') && !delivered) {
          delivered = true
          throw new Error('模拟飞书返回超时')
        }
      }, filename,
    )
    const first = open()
    const event = message('m1', '上海两天')
    expect(first.receive(event)).toBe(true)
    expect(first.receive(event)).toBe(false)
    await Promise.all([first.tick(100), first.tick(100)])
    expect(log).toHaveLength(1)
    expect(replies[0].text).toContain('收到')
    await first.close()

    const second = open()
    expect(second.receive(event)).toBe(false)
    await second.tick(4500)
    expect(replies[1].text).toContain('?k=private')
    await second.close()
    const third = open()
    await third.tick(6000)
    await third.tick(8000)
    expect(replies[1]).toEqual(replies[2])
    expect(replies).toHaveLength(3)
    expect(log.map(r => r.path)).toEqual(['/v1/tasks', '/v1/tasks/a'])
    expect(log[1].owner).toBe(log[0].owner)
    await third.close()
  })

  it('queries the latest revision for follow-ups, keeping that revision on submission retry', async () => {
    let lost = true
    const { open, log, replies } = fixture(({ path }) => {
      if (path === '/v1/tasks') return task('one', 'needs_input', '从哪里出发？')
      if (path === '/v1/trips/trip_one') return { revision: 3, task: task('one', 'needs_input') }
      if (lost) { lost = false; throw new Error('模拟请求已发出，但未收到响应') }
      return { ...task('next', 'completed'), tripId: 'trip_one' }
    })
    const bot = open()
    bot.receive(message('m1', '想去青岛'))
    await bot.tick(0)
    expect(replies[0].text).toContain('从哪里出发')
    bot.receive(message('m2', '杭州'))
    await bot.tick(10)
    await bot.tick(2000)
    expect(log[2]).toMatchObject({
      path: '/v1/trips/trip_one/messages', body: { message: '杭州', revision: 3 },
    })
    expect(log[2].key).toBeTruthy()
    expect(log[3]).toEqual(log[2])
    bot.receive(message('m3', '/new 想去西安'))
    await bot.tick(2500)
    expect(log[4]).toMatchObject({ path: '/v1/tasks', body: { message: '想去西安' } })
    await bot.close()
  })

  it('keeps users separate, queues edits and lets the owner interrupt a running task', async () => {
    const { open, log, replies } = fixture(({ path, body }) => {
      if (path === '/v1/tasks') return task((body as { message: string }).message, 'queued')
      if (path.endsWith('/cancel')) return task('a', 'cancelled')
      if (path === '/v1/tasks/a') return task('a', 'running')
      if (path === '/v1/trips/trip_a') return { revision: 1, task: task('a', 'cancelled') }
      if (path.endsWith('/messages')) return { ...task('new', 'completed'), tripId: 'trip_a' }
      return task('b', 'completed', '第二位用户的行程')
    })
    const bot = open()
    bot.receive(message('alice1', 'a', 'alice'))
    bot.receive(message('bob1', 'b', 'bob'))
    bot.receive(message('alice2', '休息一天', 'alice'))
    await bot.tick(0)
    expect(log).toHaveLength(2)
    const [alice, bob] = log.map(r => r.owner)
    expect(alice).not.toEqual(bob)
    bot.receive(message('alice3', '进度', 'alice'))
    await bot.tick(1000)
    expect(replies.at(-1)).toMatchObject({ replyTo: 'alice3', text: '正在查询' })
    bot.receive(message('alice4', '取消任务', 'alice'))
    await bot.tick(2000)
    expect(replies.at(-1)).toMatchObject({ replyTo: 'alice4', text: '这次研究已取消。' })
    await bot.tick(3000)
    expect(log.at(-1)).toMatchObject({ path: '/v1/trips/trip_a/messages', owner: alice })
    await bot.tick(4000)
    expect(replies.at(-1)?.text).toContain('第二位用户的行程')
    expect(replies.at(-1)?.replyTo).toBe('bob1')
    expect(log.filter(r => r.owner === bob).map(r => r.path)).toEqual(['/v1/tasks', '/v1/tasks/b'])
    expect(replies.filter(r => r.text.includes('已取消'))).toHaveLength(1)
    await bot.close()
  })

  it('does not leak service errors or retry conflicting writes', async () => {
    const { open, replies, log, warnings } = fixture(() =>
      Response.json({ error: { code: 'conflict', message: 'redact-this' } }, { status: 409 }))
    const bot = open()
    bot.receive(message('one', '杭州'))
    await bot.tick(0)
    await bot.tick(10_000)
    expect(log).toHaveLength(1)
    expect(replies[0].text).toContain('变化')
    expect(JSON.stringify([replies, warnings])).not.toContain('redact-this')
    await bot.close()
  })
})

it('supersedes a delayed receipt with the final page instead of blocking its delivery', async () => {
  const { open, replies } = fixture(
    r => task('a', r.path === '/v1/tasks' ? 'queued' : 'completed'),
    async reply => { if (reply.text.startsWith('收到')) throw new Error('连接中断') },
  )
  const bot = open()
  bot.receive(message('m', '北京'))
  await bot.tick(0)
  await bot.tick(5000)
  await bot.tick(12000)
  expect(replies).toHaveLength(2)
  expect(replies[1].text).toContain('/t/a?k=private')
  await bot.close()
})

it('prevents a second Feishu application from replaying another app’s durable queue', () => {
  const filename = join(mkdtempSync(join(tmpdir(), 'travel-bot-')), 'binding.sqlite')
  const first = new BotStore(filename)
  first.bind('app-a')
  first.close()
  const next = new BotStore(filename)
  expect(() => next.bind('app-b')).toThrow('已绑定其他飞书应用')
  next.close()
})
