import type { Settings } from '@travel/config'
import { defaultSourcePolicy, type Tool } from '@travel/domain'
import { createProviders } from '@travel/providers'
import type { Store } from '@travel/store'
import { isDeepStrictEqual } from 'node:util'

/** Read a single policy snapshot per task. No mutable, process-wide supplier state. */
export async function loadSources(store: Store, vault: Settings['vault']) {
  const { policy, sealed } = await store.management.sources()
  const credentials = vault.open(sealed)
  const custom = !isDeepStrictEqual(policy, defaultSourcePolicy)
  if (process.env.TRAVEL_MCP_BASE && (custom || sealed)) {
    throw new Error('请先清除本地供应商覆盖设置，再切换到远程网关。')
  }
  const options = { credentials, ...(custom && { policy }) }
  return {
    tools: countCalls(store, createProviders(options)),
    overrides: Object.keys(credentials),
    disabled: policy.disabled,
  }
}

export function countCalls(store: Store, tools: Tool[]): Tool[] {
  return tools.map((tool) => ({
    ...tool,
    async execute(args, signal) {
      let ok = false
      try {
        const result = await tool.execute(args, signal)
        ok = !!result && !(typeof result === 'object' && 'ok' in result && result.ok === false)
        return result
      } finally {
        try {
          await store.management.record(tool.name, ok)
        } catch {
          // A metrics outage should not invalidate a confirmed quote.
          console.warn('未能记录本次工具调用的用量。')
        }
      }
    },
  }))
}
