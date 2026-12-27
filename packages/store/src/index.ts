import type { Action, Page, Trip, Version } from '@travel/domain'
import { migrate, openDatabase, type Database, type Tx } from './database.js'
import { Management } from './management.js'
import { Outbox } from './outbox.js'
import { Jobs } from './jobs.js'
import {
  type Actor,
  type SourceTrip,
  type TripRow,
  ServiceError,
  appendMessage,
  editable,
  missing,
  preferences,
  publicTrip,
  saveVersion,
  snapshot,
  summary,
  tripRow,
} from './records.js'

export { ServiceError, type Actor, type SourceTrip }
export type { Job, Submission } from './jobs.js'

function apply(page: Page, action: Action) {
  if (action.type === 'confirm') return '确认行程'
  const block = page.blocks.find((b) => b.id === action.blockId)
  if (action.type === 'select' && block?.type === 'choices') {
    const option = block.options.find((o) => o.id === action.optionId)
    if (!option) missing()
    block.selectedId = option.id
    return block.title + ' · ' + option.title
  }
  if (action.type === 'check' && block?.type === 'checklist') {
    const item = block.items.find((i) => i.id === action.itemId)
    if (!item) missing()
    item.checked = action.checked
    return (item.checked ? '已完成 · ' : '待办 · ') + item.text
  }
  throw new ServiceError(422, 'INVALID_ACTION', '没有找到可操作的选项。')
}

export class Store {
  readonly jobs: Jobs
  readonly outbox: Outbox
  readonly management: Management
  private constructor(
    private db: Database,
    private base: string,
    webhookUrl?: string,
  ) {
    this.management = new Management(db)
    this.outbox = new Outbox(db, webhookUrl)
    this.jobs = new Jobs(db, base, this.outbox)
  }
  static async open(url: string, publicUrl: string, webhookUrl?: string) {
    const db = await openDatabase(url)
    try {
      await migrate(db)
      return new Store(db, publicUrl.replace(/\/$/, ''), webhookUrl)
    } catch (e) {
      await db.close()
      throw e
    }
  }
  close() {
    return this.db.close()
  }
  health() {
    return this.db.transaction(async (tx) => {
      await tx.query('SELECT 1')
    }, true)
  }

  preferences(owner: string) {
    return this.db.transaction((tx) => preferences(tx, owner), true)
  }
  savePreferences(owner: string, data: Record<string, unknown>) {
    return this.db.transaction(async (tx) => {
      await tx.query(
        'INSERT INTO preferences (owner,data) VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET data=excluded.data',
        [owner, JSON.stringify(data)],
      )
    })
  }
  list(owner: string) {
    return this.db.transaction(
      async (tx) =>
        (
          await tx.query<TripRow>(
            'SELECT * FROM trips WHERE owner=? ORDER BY updated_at DESC,id DESC LIMIT 100',
            [owner],
          )
        ).map(summary),
      true,
    )
  }
  trip(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => publicTrip(tx, await tripRow(tx, id, actor), this.base), true)
  }
  versions(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      await tripRow(tx, id, actor)
      const versions = await tx.query<{ revision: number; created_at: string; summary: string }>(
        'SELECT revision,created_at,summary FROM versions WHERE trip_id=? ORDER BY revision DESC',
        [id],
      )
      return versions.map<Version>((v) => ({
        revision: v.revision,
        createdAt: v.created_at,
        summary: v.summary,
      }))
    }, true)
  }
  version(actor: Actor, id: string, revision: number) {
    return this.db.transaction(async (tx) => {
      await tripRow(tx, id, actor)
      return snapshot(tx, id, revision)
    }, true)
  }
  private revise(
    actor: Actor,
    id: string,
    revision: number,
    fn: (tx: Tx, trip: TripRow) => Promise<void>,
  ): Promise<Trip> {
    return this.db.transaction(async (tx) => {
      const trip = await tripRow(tx, id, actor, true)
      await editable(tx, trip, revision)
      await fn(tx, trip)
      return publicTrip(tx, await tripRow(tx, id, actor), this.base)
    })
  }
  act(actor: Actor, id: string, revision: number, action: Action) {
    return this.revise(actor, id, revision, async (tx, trip) => {
      const { page } = await snapshot(tx, id, revision)
      const change = apply(page, action)
      await saveVersion(
        tx,
        trip,
        page,
        action.type === 'confirm' || (action.type === 'check' && !!trip.confirmed),
        change,
      )
    })
  }
  restore(actor: Actor, id: string, revision: number, target: number) {
    return this.revise(actor, id, revision, async (tx, trip) => {
      const { page } = await snapshot(tx, id, target)
      // Restoring a historical price or choice is not a renewed confirmation.
      await saveVersion(tx, trip, page, false, '恢复到第 ' + target + ' 版')
    })
  }

  importTrip(owner: string, legacy: SourceTrip): Promise<'imported' | 'skipped'> {
    return this.db.transaction(async (tx) => {
      const inserted = await tx.query<TripRow>(
        `INSERT INTO trips(id,owner,token,title,demo,created_at,updated_at)
        VALUES (?,?,?,?,0,?,?) ON CONFLICT(id) DO NOTHING RETURNING *`,
        [legacy.id, owner, legacy.token, legacy.page.title, legacy.createdAt, legacy.updatedAt],
      )
      if (!inserted.length) return 'skipped'
      const row = inserted[0]
      await saveVersion(
        tx,
        row,
        legacy.page,
        legacy.confirmed,
        '从旧版行程导入',
        Math.max(1, legacy.revision),
        legacy.updatedAt,
      )
      for (const msg of legacy.messages) await appendMessage(tx, row.id, msg)
      return 'imported'
    })
  }
}
