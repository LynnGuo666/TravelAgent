import { randomUUID, randomBytes } from 'node:crypto'
import type { AgentResult, AgentInput, Task, TaskEvent } from '@travel/domain'
import type { Outbox } from './outbox.js'
import type { Database, Tx } from './database.js'
import {
  type Actor,
  type TaskRow,
  type TripRow,
  ServiceError,
  active,
  appendMessage,
  conflict,
  editable,
  emit,
  hash,
  messages,
  preferences,
  publicTask,
  saveVersion,
  snapshot,
  taskRow,
  timestamp,
  tripRow,
  urlFor,
} from './records.js'

export type Submission = {
  message: string
  preferences?: Record<string, unknown>
  demo?: boolean
  existing?: { id: string; revision: number }
  idempotencyKey?: string
}
export type Job = Pick<AgentInput, 'history' | 'preferences' | 'previous' | 'message'> & {
  id: string
  tripId: string
  lease: string
  demo: boolean
}

async function startTrip(tx: Tx, owner: string, input: Submission, now: string): Promise<TripRow> {
  const id = 'tr_' + randomUUID()
  await tx.query(
    `INSERT INTO trips(id,owner,token,title,demo,trip_prefs,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?)`,
    [
      id,
      owner,
      randomBytes(24).toString('base64url'),
      Array.from(input.message).slice(0, 48).join(''),
      Number(!!input.demo),
      JSON.stringify(input.preferences ?? {}),
      now,
      now,
    ],
  )
  return tripRow(tx, id)
}
export class Jobs {
  constructor(
    private db: Database,
    private base: string,
    private outbox: Outbox,
  ) {}

  private async emit(tx: Tx, id: string) {
    const row = await emit(tx, id)
    await this.outbox.enqueue(tx, row)
    return row
  }

  async submit(actor: Actor, input: Submission): Promise<Task> {
    const { existing, idempotencyKey, ...body } = input
    if (!existing && !('owner' in actor)) throw new ServiceError(401, 'LOGIN', '创建新行程需要登录。')
    const scope = 'owner' in actor ? ['user', actor.owner] : ['link', actor.token]
    const nonce = idempotencyKey ? hash(JSON.stringify([...scope, existing?.id, idempotencyKey])) : null
    const fingerprint = hash(
      JSON.stringify([body.message, body.preferences ?? {}, !!body.demo, existing?.revision]),
    )
    return this.db.transaction(async (tx) => {
      // A client may have lost the response after commit. Replay before testing
      // the current revision, even if the original job has already finished.
      if (nonce) {
        if (tx.pg) await tx.query('SELECT pg_advisory_xact_lock(hashtext(?))', [nonce])
        const [old] = await tx.query<TaskRow>('SELECT * FROM tasks WHERE nonce=?', [nonce])
        if (old) {
          if (old.fingerprint !== fingerprint) conflict('同一个请求标记不能用于不同内容。')
          const trip = await tripRow(tx, old.trip_id, actor)
          return publicTask(old, urlFor(this.base, trip))
        }
      }
      const now = timestamp()
      let trip: TripRow
      if (existing) {
        trip = await tripRow(tx, existing.id, actor, true)
        if (trip.demo) conflict('示例只供浏览和选择，请另开旅行对话。')
        await editable(tx, trip, existing.revision)
      } else {
        if (!('owner' in actor)) throw new ServiceError(401, 'LOGIN', '需要登录。')
        trip = await startTrip(tx, actor.owner, input, now)
      }
      // A capability link must not pull the owner's private profile into new model calls.
      const prefs =
        'owner' in actor ? { ...(await preferences(tx, actor.owner)), ...JSON.parse(trip.trip_prefs) } : {}
      const id = 'task_' + randomUUID()
      await tx.query(
        `INSERT INTO tasks(id,trip_id,status,message,prefs,revision,progress,created_at,updated_at,nonce,fingerprint)
        VALUES (?,?,'queued',?,?,?,'已收到旅行需求',?,?,?,?)`,
        [id, trip.id, input.message, JSON.stringify(prefs), trip.revision, now, now, nonce, fingerprint],
      )
      await tx.query('UPDATE trips SET latest_task=?,updated_at=? WHERE id=?', [id, now, trip.id])
      await appendMessage(tx, trip.id, { role: 'user', content: input.message, createdAt: now })
      return publicTask(await this.emit(tx, id), urlFor(this.base, trip))
    })
  }

  get(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      const task = await taskRow(tx, id)
      return publicTask(task, urlFor(this.base, await tripRow(tx, task.trip_id, actor)))
    }, true)
  }
  events(actor: Actor, id: string, after: number) {
    return this.db.transaction(async (tx) => {
      const task = await taskRow(tx, id)
      const url = urlFor(this.base, await tripRow(tx, task.trip_id, actor))
      const rows = await tx.query<{ seq: number; snapshot: string }>(
        'SELECT seq,snapshot FROM events WHERE task_id=? AND seq>? ORDER BY seq LIMIT 100',
        [id, after],
      )
      return {
        events: rows.map<TaskEvent>((row) => ({ seq: row.seq, task: { ...JSON.parse(row.snapshot), url } })),
        done: !active(task) && (rows.at(-1)?.seq ?? after) >= task.seq,
      }
    }, true)
  }
  cancel(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      const task = await taskRow(tx, id, true)
      const url = urlFor(this.base, await tripRow(tx, task.trip_id, actor))
      if (!active(task)) return publicTask(task, url)
      await tx.query(
        "UPDATE tasks SET status='cancelled',progress='任务已取消',lease=NULL,expires_at=NULL WHERE id=?",
        [id],
      )
      return publicTask(await this.emit(tx, id), url)
    })
  }

  // Claim is a short transaction. No network request is made while holding a DB lock.
  claim(leaseMs: number): Promise<Job | null> {
    return this.db.transaction(async (tx) => {
      const [task] = await tx.query<TaskRow>(
        `SELECT * FROM tasks WHERE status='queued'
        OR (status='running' AND expires_at<=?) ORDER BY created_at,id LIMIT 1` +
          (tx.pg ? ' FOR UPDATE SKIP LOCKED' : ''),
        [Date.now()],
      )
      if (!task) return null
      if (task.attempts >= 3) {
        await tx.query(
          "UPDATE tasks SET status='failed',progress='运行中断',error='任务多次中断，请重新提交。',lease=NULL,expires_at=NULL WHERE id=?",
          [task.id],
        )
        await this.emit(tx, task.id)
        return null
      }
      const trip = await tripRow(tx, task.trip_id)
      const lease = randomUUID()
      await tx.query(
        `UPDATE tasks SET status='running',attempts=attempts+1,progress=?,lease=?,expires_at=? WHERE id=?`,
        [task.attempts ? '正在恢复中断的任务' : '正在理解你的需求', lease, Date.now() + leaseMs, task.id],
      )
      await this.emit(tx, task.id)
      return {
        id: task.id,
        tripId: task.trip_id,
        lease,
        demo: !!trip.demo,
        message: task.message,
        history: (await messages(tx, task.trip_id)).slice(0, -1),
        preferences: JSON.parse(task.prefs),
        previous: trip.revision ? (await snapshot(tx, trip.id, trip.revision)).page : null,
      }
    })
  }
  renew(job: Job, leaseMs: number) {
    return this.db.transaction(async (tx) => {
      const rows = await tx.query(
        "UPDATE tasks SET expires_at=? WHERE id=? AND lease=? AND status='running' RETURNING id",
        [Date.now() + leaseMs, job.id, job.lease],
      )
      return rows.length === 1
    })
  }
  private write(job: Job, action: (tx: Tx, task: TaskRow) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      const task = await taskRow(tx, job.id, true)
      if (task.status !== 'running' || job.lease !== task.lease) return false
      await action(tx, task)
      await this.emit(tx, job.id)
      return true
    })
  }
  progress(job: Job, message: string) {
    return this.write(job, async (tx) => {
      await tx.query('UPDATE tasks SET progress=? WHERE id=?', [message.slice(0, 300), job.id])
    })
  }
  release(job: Job) {
    return this.write(job, async (tx) => {
      await tx.query(
        "UPDATE tasks SET status='queued',progress='等待恢复',lease=NULL,expires_at=NULL WHERE id=?",
        [job.id],
      )
    })
  }
  fail(job: Job, message: string) {
    return this.write(job, async (tx) => {
      await tx.query(
        "UPDATE tasks SET status='failed',progress='未能完成',error=?,lease=NULL,expires_at=NULL WHERE id=?",
        [message.slice(0, 500), job.id],
      )
    })
  }
  finish(job: Job, result: AgentResult) {
    return this.write(job, async (tx, task) => {
      const trip = await tripRow(tx, task.trip_id, undefined, true)
      if (trip.latest_task !== job.id || trip.revision !== task.revision)
        conflict('此任务所依据的版本已过期。')
      const now = timestamp()
      if (result.page) await saveVersion(tx, trip, result.page, false, result.reply)
      await appendMessage(tx, trip.id, { role: 'assistant', content: result.reply, createdAt: now })
      await tx.query('UPDATE trips SET updated_at=? WHERE id=?', [now, trip.id])
      await tx.query('UPDATE tasks SET status=?,progress=?,reply=?,lease=NULL,expires_at=NULL WHERE id=?', [
        result.page ? 'completed' : 'needs_input',
        result.page ? '行程已更新' : '需要你补充一些信息',
        result.reply,
        job.id,
      ])
    })
  }
}
