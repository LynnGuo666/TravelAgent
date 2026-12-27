import { loadModelKey, settings } from '@travel/config'
import { Store } from '@travel/store'
import { createWorker } from './index.js'

loadModelKey()
const config = settings()
const store = await Store.open(config.database, config.base)
const controller = new AbortController()
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort())
console.log('旅笺后台已就绪，并发数', config.concurrency)
try {
  await createWorker(store, { concurrency: config.concurrency }).serve(controller.signal)
} finally {
  await store.close()
}
