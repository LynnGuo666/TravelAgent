import { randomUUID } from 'node:crypto'
import type { Database, Tx } from './database.js'
import { active, hash, taskRow, type TaskRow } from './records.js'

const maxAttempts = 8
const leaseMs = 60_000
type Receipt = { taskId: string; lease: string; attempt: number }

// The destination is deployment configuration. A new endpoint must never receive
// the previous endpoint's backlog. The database contains neither URL nor secret.
export class Outbox {
  private readonly target?: string
  constructor(
    private db: Database,
    destination?: string,
  ) {
    if (destination?.trim()) this.target = hash(destination.trim())
  }

  async enqueue(tx: Tx, task: TaskRow) {
    if (!this.target || active(task)) return
    await tx.query(
      'INSERT INTO webhook_jobs(task_id,target,next_at) VALUES(?,?,?) ON CONFLICT(task_id) DO NOTHING',
      [task.id, this.target, Date.now()],
    )
  }

  async claim(now = Date.now()) {
    const target = this.target
    if (!target) return null
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query<{ task_id: string; attempts: number }>(
        'SELECT task_id,attempts FROM webhook_jobs WHERE target=? AND attempts<? AND next_at<=? ORDER BY next_at,task_id LIMIT 1' +
          (tx.pg ? ' FOR UPDATE SKIP LOCKED' : ''),
        [target, maxAttempts, now],
      )
      if (!row) return null
      const task = await taskRow(tx, row.task_id)
      const status = task.status
      if (status === 'queued' || status === 'running') throw new Error('回调任务状态异常')
      const lease = randomUUID()
      await tx.query('UPDATE webhook_jobs SET lease=?,attempts=attempts+1,next_at=? WHERE task_id=?', [
        lease,
        now + leaseMs,
        task.id,
      ])
      return {
        notice: { id: task.id, taskId: task.id, tripId: task.trip_id, status, updatedAt: task.updated_at },
        receipt: { taskId: task.id, lease, attempt: row.attempts + 1 },
      }
    })
  }
  async settle({ taskId, lease, attempt }: Receipt, delivered: boolean, now = Date.now()) {
    return this.db.transaction(async (tx) => {
      const rows = delivered
        ? await tx.query('DELETE FROM webhook_jobs WHERE task_id=? AND lease=? RETURNING task_id', [
            taskId,
            lease,
          ])
        : await tx.query(
            'UPDATE webhook_jobs SET lease=NULL,next_at=? WHERE task_id=? AND lease=? RETURNING task_id',
            [now + 5000 * 2 ** (attempt - 1), taskId, lease],
          )
      return rows.length === 1
    })
  }
}
