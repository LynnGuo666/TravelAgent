import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { isAIConfigured } from '@travel/agent'
import type { Settings } from '@travel/config'
import { type Actor, type Store, ServiceError } from '@travel/store'
import { authentication, privateOwner } from './auth.js'
import { body } from './body.js'
import { adminApi } from './admin.js'

const message = z.string().trim().min(1).max(8000)
const revision = z.number().int().min(0).max(2147483646)
const ref = z.string().min(1).max(180)
const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('select'), blockId: ref, optionId: ref }),
  z.strictObject({ type: z.literal('check'), blockId: ref, itemId: ref, checked: z.boolean() }),
  z.strictObject({ type: z.literal('confirm') }),
])
const preferences = z.record(z.string().max(80), z.unknown()).refine((v) => JSON.stringify(v).length <= 10000)
const creation = z.strictObject({
  message,
  preferences: preferences.optional(),
  demo: z.boolean().optional(),
})
const nonce = z.string().trim().min(1).max(200).optional()
const failure = (code: string, message: string) => ({ error: { code, message } })
export function createApi(
  store: Store,
  config: Settings,
  options: {
    onCancel?: (id: string) => void
    aiConfigured?: boolean
    eventPollMs?: number
    serveWeb?: boolean
  } = {},
) {
  const app = new Hono<{ Variables: { actor: Actor } }>()
  const login = authentication(config)
  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'strict-origin')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; form-action 'self'",
    )
    c.header('Cache-Control', 'no-store')
    if (!login.checkRequest(c)) return c.json(failure('ORIGIN', '请求来源不受信任。'), 403)
    await next()
  })
  app.onError((err, c) => {
    if (err instanceof ServiceError) return c.json(failure(err.code, err.message), err.status)
    if (err instanceof z.ZodError)
      return c.json(failure('INVALID_INPUT', '请求内容不符合格式，请检查输入和版本号。'), 422)
    console.error('API request failed', c.req.method, c.req.routePath, err.name)
    return c.json(failure('UNAVAILABLE', '暂时无法处理请求，请稍后重试。'), 500)
  })
  app.get('/healthz', async (c) => {
    await store.health()
    return c.json({ ok: true, service: 'travel-agent' })
  })
  app.use(
    '/v1/*',
    bodyLimit({ maxSize: 65536, onError: (c) => c.json(failure('TOO_LARGE', '请求内容过长。'), 413) }),
  )
  app.route('/v1/admin', adminApi(store, config))
  app.get('/v1/config', (c) =>
    c.json({
      aiConfigured: options.aiConfigured ?? isAIConfigured(),
      authRequired: !!config.webKey,
      authenticated: !!login.actor(c),
    }),
  )
  app.post('/v1/session', async (c) => {
    login.login(c, (await body(c, z.strictObject({ key: z.string().min(1).max(1024) }))).key)
    return c.json({ ok: true })
  })
  app.delete('/v1/session', (c) => {
    login.logout(c)
    return c.json({ ok: true })
  })
  app.use('/v1/*', async (c, next) => {
    const actor = login.actor(c)
    if (!actor) return c.json(failure('LOGIN', '请登录后继续。'), 401)
    c.set('actor', actor)
    await next()
  })
  app.get('/v1/preferences', async (c) =>
    c.json({ preferences: await store.preferences(privateOwner(c.var.actor)) }),
  )
  app.put('/v1/preferences', async (c) => {
    const data = await body(c, z.strictObject({ preferences }))
    await store.savePreferences(privateOwner(c.var.actor), data.preferences)
    return c.json(data)
  })
  app.post('/v1/tasks', async (c) => {
    const input = await body(c, creation)
    return c.json(
      await store.jobs.submit(c.var.actor, {
        ...input,
        idempotencyKey: nonce.parse(c.req.header('Idempotency-Key')),
      }),
      202,
    )
  })
  app.get('/v1/tasks/:id', async (c) => c.json(await store.jobs.get(c.var.actor, c.req.param('id'))))
  app.post('/v1/tasks/:id/cancel', async (c) => {
    const task = await store.jobs.cancel(c.var.actor, c.req.param('id'))
    if (task.status === 'cancelled') options.onCancel?.(task.id)
    return c.json(task)
  })
  app.get('/v1/tasks/:id/events', async (c) => {
    const id = c.req.param('id')
    let after = z.coerce
      .number()
      .int()
      .min(0)
      .parse(c.req.header('Last-Event-ID') ?? c.req.query('after') ?? 0)
    let batch = await store.jobs.events(c.var.actor, id, after)
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      let ping = Date.now()
      while (!stream.aborted && !stream.closed) {
        for (const event of batch.events) {
          after = event.seq
          await stream.writeSSE({ event: 'task', id: String(after), data: JSON.stringify(event) })
        }
        if (batch.done) return
        if (Date.now() - ping > 12000) {
          await stream.write(': keep-alive\n\n')
          ping = Date.now()
        }
        await stream.sleep(options.eventPollMs ?? 600)
        if (stream.aborted || stream.closed) return
        batch = await store.jobs.events(c.var.actor, id, after)
      }
    })
  })
  app.get('/v1/trips', async (c) => c.json({ trips: await store.list(privateOwner(c.var.actor)) }))
  app.get('/v1/trips/:id', async (c) => c.json(await store.trip(c.var.actor, c.req.param('id'))))
  app.post('/v1/trips/:id/messages', async (c) => {
    const input = await body(c, z.strictObject({ message, revision }))
    return c.json(
      await store.jobs.submit(c.var.actor, {
        message: input.message,
        existing: { id: c.req.param('id'), revision: input.revision },
        idempotencyKey: nonce.parse(c.req.header('Idempotency-Key')),
      }),
      202,
    )
  })
  app.post('/v1/trips/:id/actions', async (c) => {
    const data = await body(c, z.strictObject({ action, revision }))
    return c.json(await store.act(c.var.actor, c.req.param('id'), data.revision, data.action))
  })
  app.get('/v1/trips/:id/versions', async (c) =>
    c.json({ versions: await store.versions(c.var.actor, c.req.param('id')) }),
  )
  app.get('/v1/trips/:id/versions/:number', async (c) =>
    c.json(
      await store.version(c.var.actor, c.req.param('id'), revision.parse(Number(c.req.param('number')))),
    ),
  )
  app.post('/v1/trips/:id/restore', async (c) => {
    const data = await body(c, z.strictObject({ revision, targetRevision: revision }))
    return c.json(await store.restore(c.var.actor, c.req.param('id'), data.revision, data.targetRevision))
  })
  if (options.serveWeb !== false) {
    const index = serveStatic({ root: config.webRoot, path: 'index.html' })
    app.get('/', index)
    app.get('/t/:id', index)
    app.get('/admin', index)
    app.get('/admin/', index)
    const files = serveStatic({ root: config.webRoot })
    app.get('/*', async (c, next) => {
      const file = await files(c, next)
      // Only a complete, versioned Vite bundle may outlive a page navigation.
      // Check the actual response too: a directory can resolve to index.html.
      if (
        file?.status === 200 &&
        /^\/assets\/[\w-]+-[\w-]{8}\.(?:js|css)$/.test(c.req.path) &&
        !c.req.url.includes('?') &&
        c.req.header('Authorization') === undefined &&
        c.req.header('X-Trip-Token') === undefined &&
        /^text\/(?:javascript|css)\b/.test(file.headers.get('Content-Type') ?? '')
      ) {
        file.headers.set('Cache-Control', 'private, max-age=31536000, immutable')
        file.headers.append('Vary', 'Authorization, X-Trip-Token')
      }
      return file
    })
  }
  app.notFound((c) => c.json(failure('NOT_FOUND', '找不到资源。'), 404))
  return app
}
