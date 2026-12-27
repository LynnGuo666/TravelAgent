import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { convertLegacyTrip, type LegacyTrip } from './convert.js'
import { LegacyInputError } from './values.js'

export type SaveLegacyTrip = (record: LegacyTrip) =>
  | 'imported'
  | 'skipped'
  | Promise<'imported' | 'skipped'>

export interface ImportOptions {
  /** Preview by default. The callback is never invoked in preview mode. */
  dryRun?: boolean
  /** Atomically insert if the ID is absent. An existing trip must never be replaced. */
  save?: SaveLegacyTrip
}

type Status = 'ready' | 'imported' | 'skipped' | 'failed'
export interface ImportFile {
  file: string
  status: Status
  reason?: string
  warnings: string[]
}

export interface ImportReport extends Record<Status, number> {
  dryRun: boolean
  total: number
  files: ImportFile[]
}

const MAX_BYTES = 8 * 1024 * 1024

/** Read one bounded snapshot. Refuse links and non-files even if swapped after readdir. */
async function readTrip(path: string): Promise<LegacyTrip> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new LegacyInputError('仅支持普通文件')
    if (stat.size > MAX_BYTES) throw new LegacyInputError('文件超过 8 MiB')
    const bytes = Buffer.alloc(stat.size + 1)
    let used = 0
    while (used < bytes.length) {
      const { bytesRead } = await file.read(bytes, used, bytes.length - used)
      if (!bytesRead) break
      used += bytesRead
    }
    if (used !== stat.size) throw new LegacyInputError('读取时文件大小发生变化')
    let input: unknown
    try {
      input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)))
    } catch {
      // Node JSON errors can echo the source, including the sharing token.
      throw new LegacyInputError('无法解析 UTF-8 JSON')
    }
    return convertLegacyTrip(input)
  } finally {
    await file.close()
  }
}

async function processFile(
  directory: string,
  name: string,
  save: SaveLegacyTrip | undefined,
): Promise<ImportFile> {
  const file = name.replace(/[\u0000-\u001f\u007f]/g, '?')
  let record: LegacyTrip
  try {
    record = await readTrip(join(directory, name))
    if (name !== record.id + '.json') throw new LegacyInputError('文件名与行程 ID 不一致')
  } catch (error) {
    return {
      file,
      status: 'failed',
      warnings: [],
      reason: error instanceof LegacyInputError ? error.message : '无法读取或转换行程文件',
    }
  }

  // Only the converter's controlled messages can enter the report, never private trip content.
  const warnings = [...record.warnings]
  if (!save) return { file, status: 'ready', warnings }
  try {
    const outcome = await save(record)
    if (outcome === 'imported') return { file, status: 'imported', warnings }
    if (outcome === 'skipped') return { file, status: 'skipped', reason: '同 ID 行程已存在', warnings }
  } catch {
    // Never pass through a DB exception: it may include raw values or a connection string.
  }
  return { file, status: 'failed', reason: '保存失败，请检查目标存储后重试', warnings }
}

/** Read only the immediate JSON files in a trusted snapshot of travel-ui's TRAVEL_DATA_DIR. */
export async function importLegacyTrips(directory: string, options: ImportOptions = {}): Promise<ImportReport> {
  const dryRun = options.dryRun !== false
  if (!dryRun && typeof options.save !== 'function') throw new TypeError('执行导入需要 save 回调')
  if (!(await lstat(directory)).isDirectory()) throw new TypeError('请提供行程快照目录')
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.name.endsWith('.json'))
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

  const report: ImportReport = {
    dryRun, total: entries.length, ready: 0, imported: 0, skipped: 0, failed: 0, files: [],
  }
  for (const entry of entries) {
    const row: ImportFile = entry.isFile()
      ? await processFile(directory, entry.name, dryRun ? undefined : options.save)
      : { file: entry.name, status: 'skipped', reason: '跳过链接或非常规文件', warnings: [] }
    report.files.push(row)
    report[row.status]++
  }
  return report
}
