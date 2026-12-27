import { createHash, timingSafeEqual } from 'node:crypto'
import {
  validatePage,
  type Message,
  type Page,
  type Task,
  type TaskStatus,
  type Trip,
  type TripSummary,
} from '@travel/domain'
import type { Tx } from './database.js'

export type Actor = { owner: string } | { token: string }
export type TripRow = {
  id: string
  owner: string
  title: string
  token: string
  revision: number
  confirmed: number
  demo: number
  latest_task: string | null
  trip_prefs: string
  updated_at: string
}
export type TaskRow = {
  id: string
  trip_id: string
  status: TaskStatus
  created_at: string
  updated_at: string
  progress: string
  error: string | null
  reply: string | null
  seq: number
  attempts: number
  lease: string | null
  message: string
  prefs: string
  revision: number
  fingerprint: string
}
export type SnapshotRow = {
  revision: number
  created_at: string
  summary: string
  confirmed: number
  page: string
}
export type SourceTrip = {
  id: string
  token: string
  page: Page
  createdAt: string
  updatedAt: string
  revision: number
  confirmed: boolean
  messages: Message[]
}
export class ServiceError extends Error {
  constructor(
    readonly status: 401 | 404 | 409 | 422 | 429,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}
export function missing(): never {
  throw new ServiceError(404, 'NOT_FOUND', '找不到这条记录，或当前链接无权访问。')
}
export function conflict(message: string): never {
  throw new ServiceError(409, 'CONFLICT', message)
}
export const timestamp = () => new Date().toISOString()
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export const locked = (tx: Tx, write: boolean) => (tx.pg && write ? ' FOR UPDATE' : '')
export const active = (task: TaskRow) => task.status === 'running' || task.status === 'queued'

export async function tripRow(tx: Tx, id: string, actor?: Actor, write = false): Promise<TripRow> {
  const [row] = await tx.query<TripRow>('SELECT * FROM trips WHERE id=?' + locked(tx, write), [id])
  if (!row) missing()
  if (actor) {
    const valid =
      'owner' in actor
        ? row.owner === actor.owner
        : timingSafeEqual(Buffer.from(hash(row.token)), Buffer.from(hash(actor.token)))
    if (!valid) missing()
  }
  return row
}

export async function taskRow(tx: Tx, id: string, write = false): Promise<TaskRow> {
  const [row] = await tx.query<TaskRow>('SELECT * FROM tasks WHERE id=?' + locked(tx, write), [id])
  return row ?? missing()
}
export function summary(row: TripRow): TripSummary {
  return {
    id: row.id,
    title: row.title,
    revision: row.revision,
    updatedAt: row.updated_at,
    confirmed: !!row.confirmed,
    demo: !!row.demo,
  }
}
export function urlFor(base: string, trip: TripRow) {
  return base + '/t/' + encodeURIComponent(trip.id) + '?k=' + encodeURIComponent(trip.token)
}
export function publicTask(row: TaskRow, url: string): Task {
  return {
    id: row.id,
    tripId: row.trip_id,
    status: row.status,
    progress: row.progress,
    url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.error && { error: row.error }),
    ...(row.reply && { reply: row.reply }),
  }
}

// Keep only the public state in the event log. A fresh link is added after authorization.
export async function emit(tx: Tx, id: string) {
  const [row] = await tx.query<TaskRow>('UPDATE tasks SET seq=seq+1,updated_at=? WHERE id=? RETURNING *', [
    timestamp(),
    id,
  ])
  await tx.query('INSERT INTO events(task_id,seq,snapshot) VALUES (?,?,?)', [
    id,
    row.seq,
    JSON.stringify(publicTask(row, '')),
  ])
  return row
}
export async function snapshot(tx: Tx, tripId: string, revision: number) {
  const [row] = await tx.query<SnapshotRow>('SELECT * FROM versions WHERE trip_id=? AND revision=?', [
    tripId,
    revision,
  ])
  if (!row) missing()
  return {
    version: { revision: row.revision, createdAt: row.created_at, summary: row.summary },
    page: validatePage(JSON.parse(row.page)),
    confirmed: !!row.confirmed,
  }
}
export async function saveVersion(
  tx: Tx,
  row: TripRow,
  input: Page,
  confirmed: boolean,
  summary: string,
  revision = row.revision + 1,
  at = timestamp(),
) {
  const page = validatePage(input)
  await tx.query(
    'INSERT INTO versions(trip_id,revision,page,confirmed,summary,created_at) VALUES (?,?,?,?,?,?)',
    [row.id, revision, JSON.stringify(page), Number(confirmed), summary.slice(0, 300), at],
  )
  await tx.query('UPDATE trips SET revision=?,title=?,confirmed=?,updated_at=? WHERE id=?', [
    revision,
    page.title,
    Number(confirmed),
    at,
    row.id,
  ])
}
export async function messages(tx: Tx, tripId: string): Promise<Message[]> {
  const rows = await tx.query<{ role: Message['role']; content: string; created_at: string }>(
    'SELECT role,content,created_at FROM messages WHERE trip_id=? ORDER BY seq DESC LIMIT 200',
    [tripId],
  )
  return rows.reverse().map((m) => ({ role: m.role, content: m.content, createdAt: m.created_at }))
}
export async function appendMessage(tx: Tx, tripId: string, m: Message) {
  await tx.query(
    `INSERT INTO messages(trip_id,seq,role,content,created_at)
    SELECT ?,COALESCE(MAX(seq),0)+1,?,?,? FROM messages WHERE trip_id=?`,
    [tripId, m.role, m.content, m.createdAt, tripId],
  )
}
export async function publicTrip(tx: Tx, row: TripRow, base: string): Promise<Trip> {
  const url = urlFor(base, row)
  return {
    ...summary(row),
    url,
    messages: await messages(tx, row.id),
    task: row.latest_task ? publicTask(await taskRow(tx, row.latest_task), url) : null,
    page: row.revision ? (await snapshot(tx, row.id, row.revision)).page : null,
  }
}
export async function editable(tx: Tx, row: TripRow, revision: number) {
  if (row.revision !== revision) conflict('行程已更新，请刷新后再修改。')
  if (row.latest_task && active(await taskRow(tx, row.latest_task)))
    conflict('有一个任务正在处理该行程，请先等待或取消。')
}
export async function preferences(tx: Tx, owner: string): Promise<Record<string, unknown>> {
  const [row] = await tx.query<{ data: string }>('SELECT data FROM preferences WHERE owner=?', [owner])
  return row ? JSON.parse(row.data) : {}
}
