import { expect, it } from 'vitest'
import { Store } from '../src/index.js'
import { randomUUID } from 'node:crypto'

const databases = [':memory:']
if (process.env.TRAVEL_TEST_POSTGRES) databases.push(process.env.TRAVEL_TEST_POSTGRES)
for (const db of databases)
  it(
    (db === ':memory:' ? 'SQLite' : 'PostgreSQL') + ' 管理设置使用版本保护且统计只含匿名状态和计数',
    async () => {
      const store = await Store.open(db, 'http://localhost')
      try {
        const admin = store.management
        const old = await admin.sources()
        const changed = { ...old, policy: { ...old.policy, disabled: ['trip'] }, sealed: 'opaque-settings' }
        const results = await Promise.allSettled([admin.saveSources(changed), admin.saveSources(changed)])
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect(await admin.sources()).toMatchObject({ ...changed, revision: old.revision + 1 })
        await expect(admin.saveSources(changed)).rejects.toMatchObject({ status: 409 })
        const user = { owner: randomUUID() }
        const t = await store.jobs.submit(user, { message: 'private-message' })
        await store.jobs.cancel(user, t.id)
        const tool = 'tool_' + randomUUID().replaceAll('-', '')
        await Promise.all([admin.record(tool, true), admin.record(tool, false)])
        const report = await admin.overview()
        expect(report.usage).toContainEqual({ tool, calls: 2, errors: 1 })
        expect(report.stats.trips).toBeGreaterThan(0)
        expect(report.recent).toContainEqual({ status: 'cancelled', updatedAt: expect.any(String) })
        for (const secret of [user.owner, t.id, t.tripId, t.url, 'private-message', 'opaque-settings'])
          expect(JSON.stringify(report)).not.toContain(secret)
        await admin.saveSources({ ...old, revision: old.revision + 1 })
      } finally {
        await store.close()
      }
    },
  )
