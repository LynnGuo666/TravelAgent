import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Page } from '@travel/domain'
import { Store } from '../src/index.js'

const base = 'https://travel.example.test'
const page: Page = {
  title: '杭州',
  blocks: [
    {
      id: 'go',
      type: 'choices',
      title: '去程',
      kind: 'transport',
      selectedId: 'a',
      options: [
        { id: 'a', title: 'G1' },
        { id: 'b', title: 'G2' },
      ],
    },
    {
      id: 'check',
      type: 'checklist',
      title: '出发前',
      items: [{ id: 'id', checked: false, text: '身份证' }],
    },
  ],
}
const urls = ['sqlite']
if (process.env.TRAVEL_TEST_POSTGRES) urls.push(process.env.TRAVEL_TEST_POSTGRES)
for (const url of urls)
  describe(url === 'sqlite' ? 'SQLite' : 'PostgreSQL', () => {
    const user = { owner: randomUUID() }
    let db: Store, peer: Store, dir: string
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'travel-store-'))
      const data = url === 'sqlite' ? join(dir, 'db.sqlite') : url
      db = await Store.open(data, base)
      peer = await Store.open(data, base)
    })
    afterEach(async () => {
      await db.close()
      await peer.close()
      await rm(dir, { force: true, recursive: true })
    })

    it('并发重复投递均返回同一个任务，只有一个 worker 领取', async () => {
      const request = { message: '杭州', idempotencyKey: randomUUID() }
      const [a, b] = await Promise.all([db.jobs.submit(user, request), peer.jobs.submit(user, request)])
      expect(a.id).toBe(b.id)
      await expect(db.jobs.submit(user, { ...request, message: '北京' })).rejects.toMatchObject({
        status: 409,
      })
      const claimed = (await Promise.all([db.jobs.claim(20000), peer.jobs.claim(20000)])).filter(
        (x) => x != null,
      )
      expect(claimed).toHaveLength(1)
      const task = claimed[0]!
      expect(task.history).toEqual([])
      expect(await db.jobs.progress(task, '查询车票')).toBe(true)
      expect(await peer.jobs.renew(task, 20000)).toBe(true)
      expect(await db.jobs.finish(task, { page, reply: '完成' })).toBe(true)
      const events = await peer.jobs.events(user, a.id, 1)
      expect(events.done).toBe(true)
      expect(events.events.map((e) => [e.seq, e.task.status])).toEqual([
        [2, 'running'],
        [3, 'running'],
        [4, 'completed'],
      ])
      expect((await db.jobs.submit(user, request)).status).toBe('completed')
    })

    it('跨用户隔离，分享链接只适用本行程且不带出私人偏好', async () => {
      await db.savePreferences(user.owner, { quiet: true, origin: '天津' })
      const a = await db.jobs.submit(user, { message: '杭州', preferences: { origin: '北京' } })
      const other = { owner: randomUUID() }
      const link = { token: new URL(a.url).searchParams.get('k')! }
      await expect(db.trip(other, a.tripId)).rejects.toMatchObject({ status: 404 })
      await expect(db.jobs.get({ token: 'bad' }, a.id)).rejects.toMatchObject({ status: 404 })
      const job = (await db.jobs.claim(10000))!
      expect(job.preferences).toEqual({ quiet: true, origin: '北京' })
      await db.jobs.finish(job, { page: null, reply: '几天？' })
      expect((await db.jobs.get(link, a.id)).status).toBe('needs_input')
      const input = { message: '两天', existing: { id: a.tripId, revision: 0 }, idempotencyKey: 'revise-1' }
      const b = await db.jobs.submit(link, input)
      const next = (await db.jobs.claim(10000))!
      expect(next.preferences).toEqual({})
      expect(next.history.map((m) => m.content)).toEqual(['杭州', '几天？'])
      await db.jobs.finish(next, { page, reply: '完成' })
      expect((await db.jobs.submit(link, input)).id).toBe(b.id)
      expect((await db.trip(user, a.tripId)).revision).toBe(1)
      expect(await db.list(other.owner)).toEqual([])
    })

    it('取消、失租重领后旧 worker 均无法覆盖新版本', async () => {
      const a = await db.jobs.submit(user, { message: '杭州' })
      const stale = (await db.jobs.claim(-10))!
      const next = (await peer.jobs.claim(30000))!
      expect(stale.id).toBe(next.id)
      expect(await db.jobs.finish(stale, { page, reply: '旧版' })).toBe(false)
      await db.jobs.cancel(user, a.id)
      expect(await peer.jobs.finish(next, { page, reply: '完成' })).toBe(false)
      expect((await db.trip(user, a.tripId)).page).toBeNull()
      expect((await db.jobs.get(user, a.id)).status).toBe('cancelled')
    })

    it('重启恢复、主动选择、确认、回退与冲突保护', async () => {
      const a = await db.jobs.submit(user, { message: '杭州' })
      const id = a.tripId
      await db.jobs.release((await db.jobs.claim(5000))!)
      const job = (await peer.jobs.claim(5000))!
      await expect(db.act(user, id, 0, { type: 'confirm' })).rejects.toMatchObject({ status: 409 })
      await peer.jobs.finish(job, { page, reply: '原始方案' })
      const r = await Promise.allSettled(
        [db, peer].map((x) => x.act(user, id, 1, { type: 'select', blockId: 'go', optionId: 'b' })),
      )
      expect(r.filter((v) => v.status === 'fulfilled')).toHaveLength(1)
      await db.act(user, id, 2, { type: 'confirm' })
      const checked = await db.act(user, id, 3, {
        type: 'check',
        blockId: 'check',
        itemId: 'id',
        checked: true,
      })
      expect(checked.confirmed).toBe(true)
      const back = await db.restore(user, id, 4, 1)
      expect(back.revision).toBe(5)
      expect(back.confirmed).toBe(false)
      expect(back.page).toEqual(page)
      expect((await db.version(user, id, 2)).page.blocks[0]).toMatchObject({ selectedId: 'b' })
      expect((await db.versions(user, id)).map((v) => v.revision)).toEqual([5, 4, 3, 2, 1])
      await db.jobs.submit(user, { message: '换酒店', existing: { id, revision: 5 } })
      const edit = (await peer.jobs.claim(5000))!
      await expect(db.jobs.finish(edit, { page: { ...page, blocks: [] }, reply: '错误' })).rejects.toThrow()
      await db.jobs.fail(edit, '保留原版')
      expect((await db.trip(user, id)).revision).toBe(5)
    })

    it('旧链接可读写，重跑导入保留后续修改', async () => {
      const at = new Date().toISOString()
      const data = {
        page,
        id: randomUUID(),
        token: randomUUID(),
        confirmed: false,
        createdAt: at,
        updatedAt: at,
        revision: 7,
        messages: [],
      }
      expect(await db.importTrip(user.owner, data)).toBe('imported')
      await db.act({ token: data.token }, data.id, 7, { type: 'confirm' })
      expect(await db.importTrip(user.owner, data)).toBe('skipped')
      expect((await db.trip(user, data.id)).revision).toBe(8)
    })
  })
