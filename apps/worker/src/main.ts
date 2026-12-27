import { loadModelKey, settings } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker, createWebhook } from './index.js'

loadModelKey()
const config = settings()
const store = await Store.open(config.database, config.base, process.env.TRAVEL_WEBHOOK_URL)
const controller = new AbortController()
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort())
console.log('旅笺后台已就绪，并发数', config.concurrency)
try {
  await createWorker(store, {
    concurrency: config.concurrency,
    webhook: createWebhook(),
    vault: config.vault,
  }).serve(controller.signal)
} finally {
  await store.close()
}
