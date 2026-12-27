import { expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../src/index.js'
import type { Page } from '@travel/domain'

it('旧快照首次改选时也更新行程，恢复原班次与日程，原版本未被改写', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'travel-timeline-'))
  const file = join(dir, 'history.sqlite')
  const owner = { owner: 'owner' }
  const id = randomUUID()
  const db = await Store.open(file, 'http://localhost')
  const at = '2027-01-01T00:00:00Z'
  const day = '2027-01-07'
  const page: Page = {
    title: '返程',
    blocks: [
      {
        type: 'timeline',
        id: 'day',
        title: '回家',
        date: day,
        items: [
          { title: '取行李', time: '10:15' },
          { title: '返程', note: 'T7330', time: '11:00–12:00' },
        ],
      },
      {
        type: 'choices',
        id: 'train',
        kind: 'transport',
        title: '返程',
        selectedId: 'a',
        options: [
          { id: 'a', title: 'T7330', departureAt: day + 'T11:00', arrivalAt: day + 'T12:00' },
          { id: 'b', title: 'T7552', departureAt: day + 'T07:16', arrivalAt: day + 'T08:24' },
        ],
      },
    ],
  }
  try {
    await db.importTrip(owner.owner, {
      id,
      token: randomUUID(),
      createdAt: at,
      updatedAt: at,
      revision: 2,
      confirmed: true,
      page,
      messages: [],
    })
    const sql = new DatabaseSync(file)
    try {
      // Emulate a pre-linkage version without touching the public read or action paths.
      sql.prepare('UPDATE versions SET page=? WHERE trip_id=? AND revision=2').run(JSON.stringify(page), id)
      const t = await db.act(owner, id, 2, { type: 'select', blockId: 'train', optionId: 'b' })
      expect(t.page?.blocks[0]).toMatchObject({
        items: [
          {},
          {
            choiceId: 'train',
            title: 'T7552',
            time: '07:16–08:24',
            conflict: expect.stringContaining('10:15'),
          },
        ],
      })
      expect(t.confirmed).toBe(false)
      const back = await db.restore(owner, id, 3, 2)
      expect(back.page?.blocks[0]).toMatchObject({
        items: [{}, { choiceId: 'train', title: 'T7330', time: '11:00–12:00' }],
      })
      expect(back.revision).toBe(4)
      expect(sql.prepare('SELECT page FROM versions WHERE trip_id=? AND revision=2').get(id)?.page).toEqual(
        JSON.stringify(page),
      )
    } finally {
      sql.close()
    }
  } finally {
    await db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
