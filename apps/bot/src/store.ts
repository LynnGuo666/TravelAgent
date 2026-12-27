import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Incoming } from './incoming.js'

export type Work = Incoming & {
  tripId: string | null
  revision: number | null
  taskId: string | null
  failures: number
}
export type Session = { tripId: string; taskId: string }
export type Reply = { uuid: string; replyTo: string; text: string }
export type Delivery = Reply & { failures: number }

function backoff(failures: number) {
  return Math.min(2 ** Math.min(failures, 9), 300) * 1000
}

/** Owned by one bot process. Inbox and outbox survive a process restart. */
export class BotStore {
  readonly #db: DatabaseSync

  constructor(filename: string) {
    if (filename !== ':memory:') {
      mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
      closeSync(openSync(filename, 'a', 0o600))
    }
    this.#db = new DatabaseSync(filename)
    this.#db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS binding (
        slot INTEGER PRIMARY KEY CHECK (slot=1), app TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        actor TEXT PRIMARY KEY, tripId TEXT NOT NULL, taskId TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS inbox (
        id TEXT PRIMARY KEY, actor TEXT NOT NULL, replyTo TEXT NOT NULL, command TEXT NOT NULL,
        text TEXT NOT NULL, tripId TEXT, revision INTEGER, taskId TEXT,
        due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, finished INTEGER
      );
      CREATE INDEX IF NOT EXISTS pending_actor ON inbox(actor) WHERE finished IS NULL;
      CREATE TABLE IF NOT EXISTS outbox (
        uuid TEXT PRIMARY KEY, replyTo TEXT NOT NULL, text TEXT NOT NULL,
        due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0
      );
    `)
  }

  bind(appId: string) {
    this.#db.prepare('INSERT OR IGNORE INTO binding VALUES (1,?)').run(appId)
    if (this.#db.prepare('SELECT app FROM binding WHERE slot=1').get()?.app !== appId) {
      throw new Error('机器人数据库已绑定其他飞书应用。请为此应用使用独立的 TRAVEL_BOT_DB。')
    }
  }

  receive(event: Incoming): boolean {
    const { id, actor, replyTo, command, text } = event
    return this.#db.prepare(
      'INSERT INTO inbox (id, actor, replyTo, command, text) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
    ).run(id, actor, replyTo, command, text).changes === 1
  }

  session(actor: string): Session | undefined {
    return this.#db.prepare('SELECT tripId, taskId FROM sessions WHERE actor=?').get(actor) as Session | undefined
  }

  // Serialize edits in each private chat, allowing /cancel and /status during research.
  work(now: number): Work[] {
    return this.#db.prepare(`
      WITH ready AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY actor ORDER BY (taskId IS NOT NULL), rowid
        ) AS rank FROM inbox AS job
        WHERE finished IS NULL AND due <= ? AND (
          command IN ('help','cancel','status') OR NOT EXISTS (
            SELECT 1 FROM inbox AS earlier
            WHERE earlier.actor=job.actor AND earlier.finished IS NULL AND earlier.rowid < job.rowid
          )
        )
      )
      SELECT * FROM ready WHERE rank=1 ORDER BY due LIMIT 16
    `).all(now) as Work[]
  }

  // Persist the exact revision before POST. Replaying after a lost server ACK
  // must keep both the body and its Idempotency-Key unchanged.
  rememberRevision(id: string, tripId: string, revision: number) {
    this.#db.prepare('UPDATE inbox SET tripId=?,revision=? WHERE id=?').run(tripId, revision, id)
  }

  #atomic(action: () => void) {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      action()
      this.#db.exec('COMMIT')
    } catch (err) {
      this.#db.exec('ROLLBACK')
      throw err
    }
  }

  #enqueue(job: Work, phase: 'accepted' | 'result', text: string) {
    const uuid = createHash('sha256').update(job.id + ':' + phase).digest('hex').slice(0, 32)
    this.#db.prepare(
      'INSERT INTO outbox(uuid,replyTo,text) VALUES (?,?,?) ON CONFLICT(uuid) DO NOTHING',
    ).run(uuid, job.replyTo, text)
  }

  track(job: Work, session: Session, due: number, receipt?: string) {
    this.#atomic(() => {
      this.#db.prepare(`
        INSERT INTO sessions(actor,tripId,taskId) VALUES (?,?,?)
        ON CONFLICT(actor) DO UPDATE SET tripId=excluded.tripId,taskId=excluded.taskId
      `).run(job.actor, session.tripId, session.taskId)
      this.#db.prepare(`
        UPDATE inbox SET taskId=?, tripId=?, text='', due=?, failures=0 WHERE id=?
      `).run(session.taskId, session.tripId, due, job.id)
      if (receipt) this.#enqueue(job, 'accepted', receipt)
    })
  }

  finish(job: Work, now: number, reply: string, cancelledTask?: string) {
    this.#atomic(() => {
      // A delayed ACK must not arrive after cancellation or block a ready result.
      this.#db.prepare(`
        DELETE FROM outbox WHERE replyTo IN (
          SELECT replyTo FROM inbox WHERE id=? OR (actor=? AND taskId=? AND finished IS NULL)
        )
      `).run(job.id, job.actor, cancelledTask ?? null)
      this.#enqueue(job, 'result', reply)
      this.#db.prepare(`
        UPDATE inbox SET finished=?,text='',replyTo='',actor='',tripId=NULL,taskId=NULL
        WHERE id=? OR (actor=? AND taskId=? AND finished IS NULL)
      `).run(now, job.id, job.actor, cancelledTask ?? null)
    })
  }

  defer(job: Work, due: number) {
    this.#db.prepare('UPDATE inbox SET due=?, failures=0 WHERE id=?').run(due, job.id)
  }

  retry(job: Work, now: number) {
    this.#db.prepare('UPDATE inbox SET due=?, failures=failures+1 WHERE id=?').run(now + backoff(job.failures), job.id)
  }

  deliveries(now: number): Delivery[] {
    // Never send a later response to the same message before its earlier ACK.
    return this.#db.prepare(`
      SELECT * FROM outbox AS item WHERE due <= ? AND NOT EXISTS (
        SELECT 1 FROM outbox AS earlier WHERE earlier.replyTo=item.replyTo AND earlier.rowid < item.rowid
      ) ORDER BY due, rowid LIMIT 16
    `).all(now) as Delivery[]
  }

  sent(uuid: string) {
    this.#db.prepare('DELETE FROM outbox WHERE uuid=?').run(uuid)
  }

  retryDelivery(reply: Delivery, now: number) {
    this.#db.prepare('UPDATE outbox SET due=?, failures=failures+1 WHERE uuid=?')
      .run(now + backoff(reply.failures), reply.uuid)
  }

  prune(now: number) {
    this.#db.prepare('DELETE FROM inbox WHERE finished < ?').run(now - 30 * 24 * 3600 * 1000)
  }

  close() { this.#db.close() }
}
