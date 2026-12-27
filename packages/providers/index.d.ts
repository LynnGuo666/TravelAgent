import type { SourcePolicy, Tool } from '@travel/domain'

export interface ProviderOptions {
  /** Omit for TRAVEL_MCP_BASE or local providers. Set null to force local execution. */
  baseUrl?: string | null
  /** Overrides server-side defaults on a single local tool set. Never sent to a remote gateway. */
  credentials?: Partial<Record<'dida' | 'tuniu' | 'amap' | 'flyai' | 'duffel', string>>
  /** Trusted server policy for this tool set. A remote gateway cannot enforce custom overrides. */
  policy?: SourcePolicy
  /** Explicit bearer token for a trusted gateway. */
  gatewayToken?: string
  timeoutMs?: number
}

export declare function createProviders(options?: ProviderOptions): Tool[]

/** Whether the optional native helper can be executed. Does not call the map service. */
export declare function mapkitAvailable(): boolean
