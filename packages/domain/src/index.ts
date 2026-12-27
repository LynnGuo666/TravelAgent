import { z } from 'zod'
import { resolveRoute } from './map.js'
import { checkLink, resolveTimeline } from './timeline.js'
export { resolveTimeline } from './timeline.js'

const id = z.string().min(1).max(180)
const label = z.string().min(1).max(300)
const note = z.string().max(4000)
const date = z.iso.date()
const amount = z.number().nonnegative().max(1e9)
export const PointSchema = z.object({
  name: label,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  coordinateSystem: z.enum(['GCJ-02', 'WGS-84']).optional(),
  note: note.optional(),
})
export type Point = z.infer<typeof PointSchema>

export const QuoteSchema = z.object({
  source: label,
  observedAt: z.string().max(64),
  evidenceId: id.optional(),
  amount: amount.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  basis: z.enum(['person', 'night', 'stay', 'group', 'ticket']),
  status: z.enum(['quoted', 'estimate', 'starting', 'unverified']),
  date: date.optional(),
  // The day the traveller wants to visit can differ from an advertised starting price.
  visitDate: date.optional(),
  nights: z.number().int().positive().max(365).optional(),
  note: note.optional(),
})
export type Quote = z.infer<typeof QuoteSchema>
const flightTime = z.iso.datetime({ local: true, offset: true }).max(50)
export const FlightSegmentSchema = z.object({
  flightNumber: label,
  origin: label,
  destination: label,
  departureAt: flightTime,
  arrivalAt: flightTime,
  departureCode: label.optional(),
  arrivalCode: label.optional(),
  departureTerminal: label.optional(),
  arrivalTerminal: label.optional(),
  // The option's quote is the only amount counted in a budget.
  quote: QuoteSchema.optional(),
})
export type FlightSegment = z.infer<typeof FlightSegmentSchema>
export const OptionSchema = z.object({
  id,
  title: label,
  subtitle: note.optional(),
  description: note.optional(),
  recommended: z.boolean().optional(),
  quote: QuoteSchema.optional(),
  transportMode: z.enum(['flight', 'train']).optional(),
  // The directed city pair survives revisions even when a switch changes both stations.
  transportLeg: z.object({ originCity: label, destinationCity: label }).optional(),
  flightSegments: z.array(FlightSegmentSchema).min(2).max(8).optional(),
  separateTickets: z.boolean().optional(),
  durationMinutes: z.number().int().positive().optional(),
  departureAt: z.string().max(50).optional(),
  arrivalAt: z.string().max(50).optional(),
  origin: label.optional(),
  destination: label.optional(),
  point: PointSchema.optional(),
  tags: z.array(label).max(20).optional(),
  url: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional(),
})
export type Option = z.infer<typeof OptionSchema>
// A day of rail service can have hundreds of departures. Keep the old page-wide
// ceiling (100 blocks of 100 choices) while allowing larger transport groups.
export const maxTransportOptions = 5000
const base = { id, title: label }
export const BlockSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('text'), text: note }),
  z.object({
    ...base,
    type: z.literal('map'),
    points: z.array(PointSchema.extend({ choiceId: id.optional() })).max(150),
    unlocated: z
      .array(z.object({ choiceId: id, index: z.number().int().min(0).max(149) }))
      .max(150)
      .optional(),
  }),
  z.object({
    ...base,
    type: z.literal('timeline'),
    date: date.optional(),
    items: z
      .array(
        z.object({
          choiceId: id.optional(),
          activity: label.optional(),
          conflict: note.optional(),
          time: z.string().max(40).optional(),
          title: label,
          note: note.optional(),
          point: PointSchema.optional(),
        }),
      )
      .min(1)
      .max(100),
  }),
  z.object({
    ...base,
    type: z.literal('choices'),
    kind: z.enum(['transport', 'stay', 'ticket', 'plan', 'other']),
    options: z.array(OptionSchema).min(1).max(maxTransportOptions),
    selectedId: id.optional(),
    quantity: z.number().int().min(1).max(1000).optional(),
  }).refine(b => b.kind === 'transport' || b.options.length <= 100, {
    path: ['options'], message: '非交通备选组最多 100 个选项',
  }),
  z.object({
    ...base,
    type: z.literal('checklist'),
    items: z
      .array(z.object({ id, text: label, checked: z.boolean() }))
      .min(1)
      .max(100),
  }),
  z.object({ ...base, type: z.literal('budget'), note: note.optional() }),
])
export type Block = z.infer<typeof BlockSchema>
const PageFields = z.object({
  title: label,
  subtitle: note.optional(),
  summary: note.optional(),
  destination: label.optional(),
  startDate: date.optional(),
  endDate: date.optional(),
  travellers: z.number().int().min(1).max(100).optional(),
  blocks: z.array(BlockSchema).min(1).max(100),
  warnings: z.array(label).max(100).optional(),
})
export type Page = z.infer<typeof PageFields>
export const PageSchema = PageFields.superRefine((page, ctx) => {
  const fail = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  if (page.startDate && page.endDate && page.startDate > page.endDate) {
    fail(['endDate'], '返程不能早于出发')
  }
  const ids = new Set<string>()
  let optionCount = 0
  page.blocks.forEach((block, index) => {
    const path = ['blocks', index]
    if (ids.has(block.id)) fail([...path, 'id'], '行程块 ID 重复')
    ids.add(block.id)
    if (block.type === 'map') {
      const count = block.points.length + (block.unlocated?.length ?? 0)
      if (!count || count > 150) fail([...path, 'points'], '地图应包含 1 到 150 个地点')
      for (const slot of [...block.points, ...(block.unlocated ?? [])]) {
        if (
          slot.choiceId &&
          !page.blocks.some((b) => b.id === slot.choiceId && b.type === 'choices' && b.kind === 'stay')
        ) {
          fail([...path, 'points'], '关联住宿已移除，请更新相关地图或移除失效的地图块')
        }
      }
    }
    if (block.type === 'timeline') {
      block.items.forEach((item, i) => {
        if (!item.choiceId) return
        const problem = checkLink(page, block, item.choiceId)
        if (problem) fail([...path, 'items', i, 'choiceId'], problem)
      })
    }
    if (block.type === 'choices') {
      optionCount += block.options.length
      const keys = new Set(block.options.map((o) => o.id))
      if (keys.size !== block.options.length) fail([...path, 'options'], '选项 ID 重复')
      if (block.selectedId && !keys.has(block.selectedId)) fail([...path, 'selectedId'], '所选方案不存在')
    }
    if (block.type === 'checklist' && new Set(block.items.map((i) => i.id)).size !== block.items.length) {
      fail([...path, 'items'], '清单 ID 重复')
    }
  })
  if (optionCount > 10_000) fail(['blocks'], '行程最多 10000 个选项，请缩小查询范围')
})
export function validatePage(page: unknown): Page {
  const parsed = PageSchema.parse(page)
  for (const [index, block] of parsed.blocks.entries()) {
    if (block.type === 'map') parsed.blocks[index] = resolveRoute(parsed, block)
    if (block.type === 'timeline') block.items = resolveTimeline(parsed, block)
  }
  return parsed
}
export { calculateBudget, type Budget } from './budget.js'
export type Message = { role: 'user' | 'assistant'; content: string; createdAt: string }
export type Tool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
}
export type AgentInput = {
  message: string
  history: Message[]
  previous: Page | null
  preferences: Record<string, unknown>
  tools: Tool[]
  signal: AbortSignal
  onProgress: (message: string) => Promise<void>
  now: string
}
export type AgentResult = { reply: string; page: Page | null }
export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'needs_input'
export type Task = {
  id: string
  tripId: string
  status: TaskStatus
  progress: string
  error?: string
  createdAt: string
  updatedAt: string
  url: string
  reply?: string
}
export type Version = { revision: number; createdAt: string; summary: string }
export type TripSummary = {
  id: string
  title: string
  revision: number
  updatedAt: string
  confirmed: boolean
  demo: boolean
}
export type Trip = TripSummary & { page: Page | null; messages: Message[]; task: Task | null; url: string }
export type TaskEvent = { seq: number; task: Task }
export type Action =
  | { type: 'select'; blockId: string; optionId: string }
  | { type: 'check'; blockId: string; itemId: string; checked: boolean }
  | { type: 'confirm' }

export {
  credentialIds,
  sourceIds,
  defaultSourcePolicy,
  SourcePolicySchema,
  type SourcePolicy,
  type CredentialId,
  type AdminOverview,
} from './admin.js'
export { compareRevisions, type RevisionChange } from './changes.js'
