import { serve } from '@hono/node-server'
import { settings, loadModelKey } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker, createWebhook } from '@travel/worker'
import { createApi } from './index.js'

loadModelKey()
const config = settings()
const store = await Store.open(config.database, config.base, process.env.TRAVEL_WEBHOOK_URL)
const worker = config.embedded
  ? createWorker(store, { concurrency: config.concurrency, webhook: createWebhook(), vault: config.vault })
  : undefined
const shutdown = new AbortController()
const app = createApi(store, config, { onCancel: (id) => worker?.cancel(id) })
const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
  console.log('旅笺已启动', config.base, worker ? '（内置后台任务）' : '（独立 worker）')
})
const serving = worker?.serve(shutdown.signal)
function close() {
  if (shutdown.signal.aborted) return
  shutdown.abort()
  server.close()
  if ('closeAllConnections' in server) server.closeAllConnections()
}
for (const name of ['SIGTERM', 'SIGINT'] as const) process.once(name, close)
server.on('close', async () => {
  await serving
  await store.close()
})
