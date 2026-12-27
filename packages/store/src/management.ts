import { SourcePolicySchema, defaultSourcePolicy, type SourcePolicy, type TaskStatus } from '@travel/domain'
import type { Database } from './database.js'
import { conflict } from './records.js'

const month = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7)
type Settings = { revision: number; policy: SourcePolicy; sealed: string | null }
type Counter = { tool: string; calls: number; errors: number }

export class Management {
  constructor(private db: Database) {}
  sources(): Promise<Settings> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query<{ revision: number; policy: string; sealed: string | null }>(
        'SELECT revision,policy,sealed FROM provider_config WHERE id=1',
      )
      return row
        ? { ...row, policy: SourcePolicySchema.parse(JSON.parse(row.policy)) }
        : { revision: 0, policy: structuredClone(defaultSourcePolicy), sealed: null }
    }, true)
  }

  saveSources(input: Settings) {
    const { revision, sealed } = input
    const policy = JSON.stringify(SourcePolicySchema.parse(input.policy))
    return this.db.transaction(async (tx) => {
      const result =
        revision === 0
          ? await tx.query(
              'INSERT INTO provider_config(id,revision,policy,sealed) VALUES(1,1,?,?) ON CONFLICT(id) DO NOTHING RETURNING revision',
              [policy, sealed],
            )
          : await tx.query(
              'UPDATE provider_config SET revision=revision+1,policy=?,sealed=? WHERE id=1 AND revision=? RETURNING revision',
              [policy, sealed, revision],
            )
      if (!result.length) conflict('来源设置已更新，请刷新后重试。')
    })
  }

  // These are tool invocations, not supplier billing units. Record no arguments,
  // user identifiers, upstream errors or model output in the usage table.
  record(tool: string, ok: boolean) {
    if (!/^[a-z0-9_]{1,64}$/.test(tool)) throw new Error('工具名称格式错误')
    return this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO tool_usage(period,tool,calls,errors) VALUES (?,?,1,?)
       ON CONFLICT(period,tool) DO UPDATE SET calls=tool_usage.calls+1,errors=tool_usage.errors+excluded.errors`,
        [month(), tool, Number(!ok)],
      )
    })
  }

  overview() {
    return this.db.transaction(async (tx) => {
      const period = month()
      const [row] = await tx.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM trips')
      const stats = { trips: Number(row.count), queued: 0, running: 0, failed: 0, completed: 0 }
      for (const item of await tx.query<{ status: TaskStatus; count: number | string }>(
        'SELECT status,COUNT(*) AS count FROM tasks GROUP BY status',
      )) {
        const k = item.status
        if (k === 'queued' || k === 'running' || k === 'failed' || k === 'completed')
          stats[k] = Number(item.count)
      }
      const recent = await tx.query<{ status: TaskStatus; updatedAt: string }>(
        'SELECT status,updated_at AS "updatedAt" FROM tasks ORDER BY updated_at DESC,id DESC LIMIT 12',
      )
      const usage = await tx.query<Counter>(
        'SELECT tool,calls,errors FROM tool_usage WHERE period=? ORDER BY calls DESC,tool',
        [period],
      )
      return { stats, recent, period, usage }
    }, true)
  }
}
