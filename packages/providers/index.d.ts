import type { Tool } from '@travel/domain'

export interface ProviderOptions {
  /** Omit for TRAVEL_MCP_BASE or local providers. Set null to force local execution. */
  baseUrl?: string | null
  /** Overrides server-side defaults on a single local tool set. Never sent to a remote gateway. */
  credentials?: Partial<Record<'dida' | 'tuniu' | 'amap' | 'flyai' | 'duffel', string>>
  /** Explicit bearer token for a trusted gateway. */
  gatewayToken?: string
  timeoutMs?: number
}

export declare function createProviders(options?: ProviderOptions): Tool[]
