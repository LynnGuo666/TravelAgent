import { z } from 'zod'
import type { TaskStatus } from './index.js'

export const credentialIds = ['dida', 'flyai', 'tuniu', 'amap', 'duffel'] as const
export const sourceIds = ['rail12306', ...credentialIds, 'mapkit', 'osm', 'trip'] as const
export type CredentialId = (typeof credentialIds)[number]
export type SourcePolicy = {
  disabled: string[]
  priorities: { trains: string[]; flights: string[]; attractions: string[]; map: string[] }
}
export const defaultSourcePolicy: SourcePolicy = {
  disabled: [],
  priorities: {
    trains: ['rail12306', 'flyai', 'tuniu'],
    flights: ['flyai', 'tuniu', 'duffel'],
    attractions: ['flyai', 'tuniu'],
    map: ['amap', 'mapkit', 'osm'],
  },
}
function order(values: string[]) {
  return z
    .array(z.string())
    .length(values.length)
    .refine((arr) => values.every((v) => arr.includes(v)))
}
const defaults = defaultSourcePolicy.priorities
export const SourcePolicySchema = z.strictObject({
  disabled: z
    .array(z.enum(sourceIds))
    .max(sourceIds.length)
    .refine((a) => a.length === new Set(a).size),
  priorities: z.strictObject({
    trains: order(defaults.trains),
    flights: order(defaults.flights),
    attractions: order(defaults.attractions),
    map: order(defaults.map),
  }),
})

export type AdminOverview = {
  revision: number
  policy: SourcePolicy
  aiConfigured: boolean
  remote: boolean
  canSaveCredentials: boolean
  providers: {
    id: string
    label: string
    description: string
    enabled: boolean
    credential: 'environment' | 'override' | 'missing' | 'none' | 'remote'
    keySupported: boolean
  }[]
  stats: { trips: number; queued: number; running: number; failed: number; completed: number }
  recent: { status: TaskStatus; updatedAt: string }[]
  period: string
  usage: { tool: string; calls: number; errors: number }[]
}
