import { expect, it, vi } from 'vitest'
import { credentialVault } from '@travel/config'
import type { Tool } from '@travel/domain'
import { Store } from '@travel/store'
import { createWorker } from '../src/index.js'
import { countCalls, loadSources } from '../src/sources.js'

it('后台统计只有匿名计数，区分数据源拒绝、抛错和成功', async () => {
  const store = await Store.open(':memory:', 'http://localhost')
  const fake: Tool = {
    name: 'travel_search',
    description: '',
    inputSchema: {},
    execute: async ({ fail }) => {
      if (fail === 2) throw new Error('example')
      return { ok: !fail }
    },
  }
  try {
    const [tool] = countCalls(store, [fake])
    const signal = AbortSignal.timeout(5000)
    await tool.execute({}, signal)
    await tool.execute({ fail: 1 }, signal)
    await expect(tool.execute({ fail: 2 }, signal)).rejects.toThrow('example')
    expect((await store.management.overview()).usage).toEqual([
      { tool: 'travel_search', calls: 3, errors: 2 },
    ])
  } finally {
    await store.close()
  }
})
it('本地自定义策略或持久凭据不能静默随新网关外发', async () => {
  const store = await Store.open(':memory:', 'http://localhost')
  const vault = credentialVault('11'.repeat(32))
  try {
    const initial = await store.management.sources()
    await store.management.saveSources({ ...initial, sealed: vault.seal({ dida: 'fake' }) })
    vi.stubEnv('TRAVEL_MCP_BASE', 'https://gateway.invalid')
    await expect(loadSources(store, vault)).rejects.toThrow(/远程网关/)
    await expect(loadSources(store, credentialVault())).rejects.toThrow(/TRAVEL_CREDENTIAL_KEY/)
  } finally {
    vi.unstubAllEnvs()
    await store.close()
  }
})

it('常驻 worker 为新任务读取新策略，正在执行的任务仍使用自己的快照', async () => {
  vi.stubEnv('TRAVEL_MCP_BASE', '')
  const store = await Store.open(':memory:', 'http://localhost')
  const vault = credentialVault('af'.repeat(32))
  const results: unknown[] = []
  try {
    const base = await store.management.sources()
    const worker = createWorker(store, {
      vault,
      run: async ({ tools, signal }) => {
        const active = await store.management.sources()
        const name = active.revision === 1 ? 'travel_trip_discover' : 'travel_search_stays'
        if (active.revision === 1) {
          await store.management.saveSources({ ...active, policy: { ...base.policy, disabled: ['dida'] } })
        }
        results.push(await tools.find((t) => t.name === name)!.execute({}, signal))
        return { page: null, reply: '请问需要去哪里？' }
      },
    })
    await store.management.saveSources({ ...base, policy: { ...base.policy, disabled: ['trip'] } })
    for (const message of ['第一条', '第二条']) {
      await store.jobs.submit({ owner: 'owner' }, { message })
      expect(await worker.once()).toBe(true)
    }
    expect(results).toMatchObject([
      { ok: false, warnings: [expect.stringMatching(/trip 已禁用/)] },
      { ok: false, warnings: [expect.stringMatching(/dida 已禁用/)] },
    ])
    expect((await store.management.overview()).usage).toHaveLength(2)
  } finally {
    vi.unstubAllEnvs()
    await store.close()
  }
})
