import { PageSchema, type Message, type Page } from '@travel/domain'

import { choiceBlocks } from './choices.js'
import { groupedSnapshot } from './grouped.js'
import { itineraryBlocks } from './itinerary.js'
import {
  addDays, dayOf, isRow, LegacyInputError, positive, row, rows, strings, text,
  timestamp, type Row, type Warnings,
} from './values.js'

export interface LegacyTrip {
  id: string
  /** Private access credential for the old sharing link. Never send to the model or report. */
  token: string
  page: Page
  createdAt: string
  updatedAt: string
  revision: number
  confirmed: boolean
  messages: Message[]
  /** Controlled diagnostic strings. Original trip notes belong exclusively to page/messages. */
  warnings: string[]
}

function feedback(trip: Row, updatedAt: string, warnings: Warnings): Message[] {
  const messages: Message[] = []
  for (const decision of rows(trip.decisions)) {
    if (decision.action !== 'revise' && decision.action !== 'confirm') {
      warnings.add('已跳过无法识别的反馈类型')
      continue
    }
    const note = text(decision.note)
    messages.push({
      role: 'user',
      content: decision.action === 'confirm'
        ? ['确认行程', note].filter(Boolean).join(' · ')
        : note || '申请调整行程',
      createdAt: timestamp(decision.at) ?? updatedAt,
    })
  }
  return messages
}

function makePage(input: Row, warnings: Warnings): Page {
  const grouped = groupedSnapshot(input, warnings)
  const trip = grouped?.trip ?? input
  const intent = row(trip.intent ?? trip.fromIntent)
  const destination = text(trip.destCity) || text(intent.destCity) || undefined
  const title = text(trip.title) || text(intent.title) || destination
  if (!title) throw new LegacyInputError('缺少行程标题或目的地')
  const startDate = dayOf(trip.startDate ?? intent.startDate)
  if (!startDate) warnings.add('缺少有效出发日期')
  const days = positive(trip.days ?? intent.days, 365)
  const endDate = days ? addDays(startDate, days - 1) : dayOf(rows(trip.daysDetail).at(-1)?.date)
  const travellers = positive(trip.travellers ?? intent.travellers, 100)
  if (trip.travellers != null && !travellers) warnings.add('旧记录出行人数无效')

  const choices = grouped?.choices ?? choiceBlocks(trip, warnings)
  const blocks = [...choices, ...itineraryBlocks(trip, startDate, warnings)]
  const notes = strings(trip.notes)
  if (notes.length) blocks.push({ type: 'text', id: 'legacy-notes', title: '出行提示', text: notes.join('\n') })
  if (blocks.some(block => block.type === 'choices') || trip.budget) {
    blocks.push({
      type: 'budget', id: 'legacy-budget', title: '费用预算',
      note: ['历史报价尚未复核，未沿用旧合计。请重新查询后再确认费用。', grouped?.breakdown]
        .filter(Boolean).join('\n'),
    })
  }
  if (!blocks.length) {
    blocks.push({ type: 'text', id: 'legacy-draft', title: '行程草稿', text: '旧行程尚未添加具体安排。' })
  }

  const originalWarnings = [
    ...strings(trip.warnings),
    ...rows(trip.daysDetail).flatMap(day => strings(day.warnings)),
  ]
  const result = PageSchema.safeParse({
    title, destination, startDate, endDate, travellers, subtitle: text(trip.subtitle) || undefined,
    blocks, warnings: [...new Set([...warnings, ...originalWarnings])],
  })
  if (!result.success) {
    // Present field paths but not error text or old values to operators.
    const field = result.error.issues[0].path.join('.')
    throw new LegacyInputError('行程超出页面限制或格式无效，检查 ' + field)
  }
  return result.data
}

/** Pure conversion of a single saved travel-ui snapshot. Never fetch or execute imported data. */
export function convertLegacyTrip(input: unknown): LegacyTrip {
  if (!isRow(input)) throw new LegacyInputError('行程必须是 JSON 对象')
  const { id, token } = input
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(id)) {
    throw new LegacyInputError('行程 ID 无效')
  }
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,256}$/.test(token)) {
    throw new LegacyInputError('缺少有效的旧分享令牌')
  }
  const warnings = new Set<string>()
  const created = timestamp(input.created_at ?? input.generated_at)
  const updated = timestamp(input.updated_at)
  if (!created && !updated) warnings.add('无有效存档时间，创建时间暂记为 Unix 纪元')
  const createdAt = created ?? updated ?? '1970-01-01T00:00:00.000Z'
  const updatedAt = updated ?? createdAt
  const revision = positive(input.revision, 2_147_483_647) ?? 1
  const confirmed = input.status === 'confirmed' ||
    (input.status == null && rows(input.decisions).at(-1)?.action === 'confirm')
  const messages = feedback(input, updatedAt, warnings)
  const page = makePage(input, warnings)
  if (JSON.stringify([page, messages]).includes(token)) {
    throw new LegacyInputError('旧分享令牌出现在行程正文，请先脱敏')
  }
  return { id, token, page, createdAt, updatedAt, revision, confirmed, messages, warnings: [...warnings] }
}
