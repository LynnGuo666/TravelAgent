import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { importLegacyTrips, type LegacyTrip } from '../src/index.js'
import { fixture } from './fixture.js'

describe('批量导入', () => {
  let dir: string
  const write = (id: string, input = { ...fixture, id }) =>
    writeFile(join(dir, id + '.json'), JSON.stringify(input))

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'travel-legacy-'))
  })
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('缺省只预览。未明确提供保存函数时拒绝写入', async () => {
    await write('tr_example')
    const save = vi.fn()
    const report = await importLegacyTrips(dir, { save })
    expect(report).toMatchObject({ dryRun: true, total: 1, ready: 1, imported: 0, skipped: 0, failed: 0 })
    expect(save).not.toHaveBeenCalled()
    expect(JSON.stringify(report)).not.toContain(fixture.token)
    await expect(importLegacyTrips(dir, { dryRun: false })).rejects.toThrow(/save/)
  })

  it('遇到坏文件、同名冲突或保存失败仍继续，重复执行可补齐且不覆盖', async () => {
    await write('tr_a')
    await write('tr_b')
    await write('tr_c')
    await write('tr_bad_id', fixture)
    await writeFile(join(dir, 'tr_broken.json'), '{"token":"' + fixture.token)
    await writeFile(join(dir, 'partial.tmp'), '{}')
    const db = new Map<string, LegacyTrip>()
    let failed = false
    const save = async (record: LegacyTrip) => {
      if (db.has(record.id)) return 'skipped' as const
      if (record.id === 'tr_b' && !failed) {
        failed = true
        throw new Error('模拟数据库故障 ' + record.token)
      }
      db.set(record.id, record)
      return 'imported' as const
    }
    const options = { dryRun: false, save }
    const first = await importLegacyTrips(dir, options)
    expect(first).toMatchObject({ total: 5, imported: 2, skipped: 0, failed: 3 })
    expect(first.files.map(x => x.file)).toEqual(['tr_a.json', 'tr_b.json', 'tr_bad_id.json', 'tr_broken.json', 'tr_c.json'])
    expect(JSON.stringify(first)).not.toMatch(/模拟数据库故障|第二天晚点走|synthetic_token|山城两日/)
    expect([...db.keys()]).toEqual(['tr_a', 'tr_c'])
    const previous = db.get('tr_a')
    const again = await importLegacyTrips(dir, options)
    expect(again).toMatchObject({ total: 5, imported: 1, skipped: 2, failed: 2 })
    expect(db.get('tr_a')).toBe(previous)
    expect(db.get('tr_b')?.token).toBe(fixture.token)
    expect(JSON.parse(await readFile(join(dir, 'tr_a.json'), 'utf8'))).toEqual({ ...fixture, id: 'tr_a' })
  })

  it('拒绝软链接、目录、超大文件、非法编码，忽略非 JSON 临时文件', async () => {
    const large = join(dir, 'huge.json')
    await writeFile(large, '{}')
    await truncate(large, 8 * 1024 * 1024 + 1)
    await writeFile(join(dir, 'invalid.json'), Buffer.from([0xff, 0xfe]))
    await mkdir(join(dir, 'nested.json'))
    await writeFile(join(dir, 'elsewhere.txt'), JSON.stringify({ ...fixture, id: 'link' }))
    await symlink(join(dir, 'elsewhere.txt'), join(dir, 'link.json'))
    const save = vi.fn()
    const report = await importLegacyTrips(dir, { dryRun: false, save })
    expect(save).not.toHaveBeenCalled()
    expect(report).toMatchObject({ total: 4, imported: 0, skipped: 2, failed: 2 })
    expect(report.files[0].reason).toContain('8 MiB')
    expect(report.files[1].reason).toContain('UTF-8')
  })
})
