import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { expect, it } from 'vitest'
import { serverFromEnv } from '../src/index.js'

it('requires a service credential and a host-controlled identity', () => {
  expect(() => serverFromEnv({ TRAVEL_USER_ID: 'bot' })).toThrow('TRAVEL_API_KEY')
  expect(() => serverFromEnv({ TRAVEL_API_KEY: 'test' })).toThrow('TRAVEL_USER_ID')
})

it('drives research, continuation and restore over actual MCP stdio without trusting agent-supplied users', async () => {
  const requests: { path: string; auth?: string; owner?: string; key?: string; data: object }[] = []
  const api = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const path = req.method + ' ' + req.url
    requests.push({
      path, auth: req.headers.authorization, owner: String(req.headers['x-travel-user']),
      key: String(req.headers['idempotency-key']), data: body ? JSON.parse(body) : {},
    })
    res.setHeader('content-type', 'application/json')
    if (path.endsWith('/unavailable')) {
      res.statusCode = 404
      return res.end(JSON.stringify({ error: { code: 'not_found', message: '任务不可访问' } }))
    }
    const status = path.endsWith('/cancel') ? 'cancelled' : 'completed'
    res.end(JSON.stringify({ id: 'a', status, tripId: 'b', revision: 1 }))
  })
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const bound = api.address()
  if (!bound || typeof bound === 'string') throw new Error('测试服务未启动')
  const client = new Client({ name: 'test-agent', version: '0.1.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/main.ts'],
    cwd: resolve(import.meta.dirname, '..'),
    env: {
      TRAVEL_API_URL: 'http://127.0.0.1:' + bound.port,
      TRAVEL_API_KEY: 'test-only', TRAVEL_USER_ID: 'agent-one',
    },
  })
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name: 'travel_' + name, arguments: args })

  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    expect(tools.map(t => t.name)).toContain('travel_create_task')
    const bad = await call('create_task', { message: '上海', userId: 'someone-else' })
    expect(bad.isError).toBe(true)
    expect(requests).toHaveLength(0)

    const started = await call('create_task', { message: '去南京', idempotencyKey: 'safe-retry' })
    expect(started.structuredContent).toMatchObject({ id: 'a', tripId: 'b' })
    expect(JSON.stringify(started)).not.toContain('test-only')
    const tripId = 'b'
    await call('get_task', { taskId: 'a', waitSeconds: 1 })
    await call('list_trips', {})
    await call('get_trip', { tripId })
    await call('revise_trip', { tripId, message: '改去杭州', revision: 1 })
    await call('list_versions', { tripId })
    await call('get_version', { tripId, revision: 1 })
    await call('restore_version', { tripId, revision: 2, targetRevision: 1 })
    await call('cancel_task', { taskId: 'a' })
    const denied = await call('get_task', { taskId: 'unavailable' })
    expect(denied.isError).toBe(true)
    expect(denied.structuredContent).toMatchObject({ error: { code: 'not_found', status: 404 } })

    expect(requests.map(r => r.path)).toEqual([
      'POST /v1/tasks', 'GET /v1/tasks/a', 'GET /v1/trips', 'GET /v1/trips/b',
      'POST /v1/trips/b/messages', 'GET /v1/trips/b/versions', 'GET /v1/trips/b/versions/1',
      'POST /v1/trips/b/restore', 'POST /v1/tasks/a/cancel', 'GET /v1/tasks/unavailable',
    ])
    expect(requests[0]).toMatchObject({ key: 'safe-retry', data: { message: '去南京' } })
    expect(requests[4].data).toEqual({ message: '改去杭州', revision: 1 })
    expect(requests[7].data).toEqual({ revision: 2, targetRevision: 1 })
    expect(requests.every(r => r.auth === 'Bearer test-only' && r.owner === 'agent-one')).toBe(true)
  } finally {
    await client.close()
    api.closeAllConnections()
    await new Promise<void>(resolve => api.close(() => resolve()))
  }
}, 20_000)
