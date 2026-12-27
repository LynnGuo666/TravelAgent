import { mkdirSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import postgres from 'postgres'

// DatabaseSync waits synchronously on a busy database. Separate connections in
// the same event loop must yield to the active writer instead of blocking it.
const sqliteLocks = new Map<string | symbol, Promise<void>>()

type Param = string | number | null
export type Tx = {
  pg: boolean
  query<T>(statement: string, params?: Param[]): Promise<T[]>
}
export interface Database {
  transaction<T>(fn: (tx: Tx) => Promise<T>, readOnly?: boolean): Promise<T>
  close(): Promise<void>
}

// The same bounded operations run against either a local SQLite file or Postgres.
// Only static SQL appears in statements. Values always use placeholders.
export async function openDatabase(url: string): Promise<Database> {
  if (/^postgres(ql)?:\/\//.test(url)) {
    const pool = postgres(url, { max: 8, connect_timeout: 8, idle_timeout: 20, onnotice: () => {} })
    return {
      transaction: async <T>(fn: (tx: Tx) => Promise<T>, readOnly = false) => {
        const mode = readOnly ? 'isolation level repeatable read read only' : ''
        return pool.begin(mode, async (sql) =>
          fn({
            pg: true,
            async query<Row>(statement: string, params: Param[] = []) {
              let i = 0
              return Array.from(
                await sql.unsafe(
                  statement.replace(/\?/g, () => '$' + ++i),
                  params,
                ),
              ) as Row[]
            },
          }),
        ) as Promise<T>
      },
      close: () => pool.end({ timeout: 5 }),
    }
  }
  if (!url || url.includes('://')) throw new Error('数据库必须为 SQLite 文件路径或 PostgreSQL URL')
  const { DatabaseSync } = await import('node:sqlite')
  if (url !== ':memory:') mkdirSync(dirname(url), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(url)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
  const tx: Tx = {
    pg: false,
    async query<Row>(statement: string, params: Param[] = []) {
      return db.prepare(statement).all(...params) as Row[]
    },
  }
  // Async callbacks may yield between SQLite statements. Keep a single logical
  // transaction on this connection, including reads, even when callers overlap.
  const key = url === ':memory:' ? Symbol() : realpathSync(url)
  return {
    async transaction(fn, readOnly = false) {
      const previous = sqliteLocks.get(key)
      let done!: () => void
      const idle = new Promise<void>((resolve) => {
        done = resolve
      })
      sqliteLocks.set(key, idle)
      await previous
      try {
        db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE')
        try {
          const value = await fn(tx)
          db.exec('COMMIT')
          return value
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      } finally {
        if (sqliteLocks.get(key) === idle) sqliteLocks.delete(key)
        done()
      }
    },
    async close() {
      await sqliteLocks.get(key)
      db.close()
    },
  }
}

const tables = [
  `CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, token TEXT NOT NULL, title TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0, confirmed INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL,
    latest_task TEXT, trip_prefs TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS trips_dashboard ON trips(owner, updated_at DESC)',
  `CREATE TABLE IF NOT EXISTS versions (
    trip_id TEXT NOT NULL REFERENCES trips(id), revision INTEGER NOT NULL,
    page TEXT NOT NULL, confirmed INTEGER NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(trip_id,revision)
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    trip_id TEXT NOT NULL REFERENCES trips(id), seq INTEGER NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(trip_id,seq)
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id), status TEXT NOT NULL,
    message TEXT NOT NULL, prefs TEXT NOT NULL, revision INTEGER NOT NULL,
    progress TEXT NOT NULL, reply TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    nonce TEXT UNIQUE, fingerprint TEXT NOT NULL, lease TEXT, expires_at BIGINT,
    attempts INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0
  )`,
  'CREATE INDEX IF NOT EXISTS claim_tasks ON tasks(status,expires_at,created_at)',
  "CREATE UNIQUE INDEX IF NOT EXISTS one_active_task ON tasks(trip_id) WHERE status IN ('queued','running')",
  `CREATE TABLE IF NOT EXISTS events (
    task_id TEXT NOT NULL REFERENCES tasks(id), seq INTEGER NOT NULL, snapshot TEXT NOT NULL,
    PRIMARY KEY(task_id,seq)
  )`,
  `CREATE TABLE IF NOT EXISTS webhook_jobs (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id), target TEXT NOT NULL, next_at BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, lease TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS webhook_due ON webhook_jobs(target,next_at)',
  `CREATE TABLE IF NOT EXISTS provider_config (
    id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, policy TEXT NOT NULL, sealed TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tool_usage (
    period TEXT NOT NULL, tool TEXT NOT NULL, calls INTEGER NOT NULL, errors INTEGER NOT NULL,
    PRIMARY KEY(period, tool)
  )`,
  'CREATE TABLE IF NOT EXISTS preferences (owner TEXT PRIMARY KEY, data TEXT NOT NULL)',
]
export async function migrate(db: Database) {
  await db.transaction(async (tx) => {
    if (tx.pg) await tx.query('SELECT pg_advisory_xact_lock(721834010)')
    for (const table of tables) await tx.query(table)
  })
}
