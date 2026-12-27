import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { PageSchema, type AgentResult, type Block, type Option, type Page, type Point } from '@travel/domain'
import type { EvidenceBook } from './evidence.js'

// Prices belong in structured fields so changing a choice never leaves stale totals in prose.
const text = z.string().trim().min(1).max(4000)
  .refine(s => !/(?:[¥￥$€£]|(?:CNY|USD|EUR|JPY)\s*)\s*\d|\d[\d.,]*\s*(?:元|块钱|美元|人民币|CNY|USD|EUR|JPY)|https?:\/\//iu.test(s),
    '请删除正文里的金额和链接，只在选项中引用报价或填写独立估算')
const title = text.max(300)
const id = z.string().trim().min(1).max(180)
const ref = z.string().regex(/^q\d+\.\d+(?:\.s\d+)?$/)
const shared = { id, title }
const option = z.strictObject({
  id, ref: ref.optional(), title: title.optional(), subtitle: text.optional(),
  description: text.optional(), recommended: z.boolean().optional(),
  estimate: z.strictObject({
    amount: z.number().min(0).max(1e9), currency: z.string().regex(/^[A-Z]{3}$/),
    basis: z.enum(['person', 'group']), note: title,
  }).optional(),
})

const block = z.discriminatedUnion('type', [
  z.strictObject({ ...shared, type: z.literal('text'), text }),
  z.strictObject({ ...shared, type: z.literal('map'), pointRefs: z.array(ref).min(1).max(150) }),
  z.strictObject({ ...shared, type: z.literal('timeline'), date: z.iso.date().optional(),
    items: z.array(z.strictObject({
      time: text.max(40).optional(), title, note: text.optional(), pointRef: ref.optional(),
    })).min(1).max(100) }),
  z.strictObject({ ...shared, type: z.literal('choices'),
    kind: z.enum(['transport', 'stay', 'ticket', 'plan', 'other']),
    options: z.array(option).min(1).max(100), selectedId: id.optional(),
    quantity: z.number().int().min(1).max(1000).optional() }),
  z.strictObject({ ...shared, type: z.literal('checklist'),
    items: z.array(z.strictObject({ id, text: title, checked: z.boolean().optional() })).min(1).max(100) }),
  z.strictObject({ ...shared, type: z.literal('budget'), note: text.optional() }),
])

export const publish = z.strictObject({
  reply: text.max(1000), title: title.optional(), subtitle: text.optional(), summary: text.optional(),
  destination: title.optional(), startDate: z.iso.date().optional(), endDate: z.iso.date().optional(),
  travellers: z.number().int().min(1).max(100).optional(), warnings: z.array(title).max(100).optional(),
  blocks: z.array(block).max(100).optional(), removeBlockIds: z.array(id).max(100).optional(),
  order: z.array(id).max(100).optional(),
  selections: z.array(z.strictObject({ blockId: id, optionId: id })).max(100).optional(),
})
export const ask = z.strictObject({ question: text.max(1000) })
export const review = z.strictObject({
  queryId: z.string().regex(/^q\d+$/), keyword: z.string().max(100).optional(),
  offset: z.number().int().min(0).max(1000).optional(),
})
export const readBlock = z.strictObject({ blockId: id })

/** Validation errors are returned only to the model. Never echo third-party payloads here. */
export class DraftError extends Error {
  constructor(message: string, readonly kind = 'invalid_arguments') { super(message) }
}

function unique(ids: string[], label: string) {
  if (new Set(ids).size !== ids.length) throw new DraftError(label + ' 不可重复')
}

function resolveOption(
  item: z.infer<typeof option>,
  kind: Extract<Block, { type: 'choices' }>['kind'],
  book: EvidenceBook,
  now: string,
): Option {
  if (item.ref) {
    if (item.estimate) throw new DraftError('同一选项不能同时使用 ref 和 estimate')
    const record = book.get(item.ref)
    if (!record || !(record.kind === kind || (record.kind === 'place' && (kind === 'other' || kind === 'plan')))) {
      throw new DraftError('选项 ' + item.id + ' 需引用本次对应种类的 ref，无法使用 ' + item.ref, 'invalid_ref')
    }
    // Never let a suggested title relabel a real hotel, train or fare.
    return { ...record.option, id: item.id, description: item.description, recommended: item.recommended }
  }
  if (kind !== 'plan' && kind !== 'other') {
    throw new DraftError(kind + ' 的选项只接受本次供应商返回的 ref。没有结果时请用文本说明，不要编造。')
  }
  if (!item.title) throw new DraftError('自拟选项需要 title')
  if (item.estimate && kind !== 'other') throw new DraftError('估算只适用于 other 类别的杂费')
  const { estimate, ...base } = item
  return {
    ...base, title: item.title,
    ...(estimate && { quote: { ...estimate, observedAt: now, source: '行程估算', status: 'estimate' } }),
  }
}

function location(book: EvidenceBook, key: string): Point {
  const point = book.get(key)?.option.point
  if (!point) throw new DraftError('地点 ' + key + ' 没有有效坐标，请查地图或移除引用', 'missing_point')
  return point
}

function materialise(
  input: z.infer<typeof block>, previous: Block | undefined, book: EvidenceBook, now: string,
): Block {
  switch (input.type) {
    case 'map':
      return { type: 'map', id: input.id, title: input.title, points: input.pointRefs.map(key => location(book, key)) }
    case 'timeline':
      return { ...input, items: input.items.map(({ pointRef, ...item }) =>
        pointRef ? { ...item, point: location(book, pointRef) } : item) }
    case 'checklist': {
      unique(input.items.map(item => item.id), '清单项 id')
      const old = previous?.type === 'checklist' ? previous.items : []
      return {
        ...input,
        items: input.items.map(item => ({
          ...item, checked: item.checked ?? old.find(existing => existing.id === item.id)?.checked ?? false,
        })),
      }
    }
    case 'choices': {
      unique(input.options.map(item => item.id), '同一组的选项 id')
      unique(input.options.flatMap(item => item.ref ? [item.ref] : []), '同一组的报价 ref')
      const options = input.options.map(item => resolveOption(item, input.kind, book, now))
      const prior = previous?.type === 'choices' ? previous.selectedId : undefined
      const selectedId = input.selectedId
        ?? options.find(item => item.id === prior)?.id
        ?? options.find(item => item.recommended)?.id
        ?? options[0]!.id
      if (!options.some(o => o.id === selectedId)) throw new DraftError(input.id + ' 的 selectedId 必须是该组的选项 id')
      return { ...input, options, selectedId }
    }
    default:
      return input
  }
}

function checkDates(page: Page) {
  const outside = (value?: string) => value && ((page.startDate && value < page.startDate) ||
    (page.endDate && value > page.endDate))
  if (page.startDate && page.endDate && page.startDate > page.endDate) throw new DraftError('结束日期不能早于出发日期')
  for (const b of page.blocks) {
    if (b.type === 'timeline' && outside(b.date)) throw new DraftError(b.id + ' 的日期超出了行程范围')
    if (b.type === 'choices' && b.options.some(o => outside(o.departureAt?.slice(0, 10)) ||
        (o.quote?.status === 'quoted' && outside(o.quote.date)))) {
      throw new DraftError(b.id + ' 中有旧日期的班次或报价，请按新日期重新查询并替换该块，或移除', 'stale_price')
    }
  }
}

/** Patch an isolated copy. Missing fields and untouched blocks always retain the previous value. */
export function composePage(args: unknown, previous: Page | null, book: EvidenceBook, now: string): AgentResult {
  const { reply, blocks = [], order, removeBlockIds = [], selections = [], ...meta } = publish.parse(args)
  if (!previous && (!meta.title || !blocks.length)) throw new DraftError('初次生成需要 title 和非空 blocks')
  unique(blocks.map(b => b.id), '块 id')
  unique(removeBlockIds, '要移除的块 id')
  unique(selections.map(s => s.blockId), '要选择的块 id')

  const state = new Map(previous?.blocks.map(b => [b.id, b]))
  for (const key of removeBlockIds) {
    if (!state.delete(key) || blocks.some(b => b.id === key)) throw new DraftError('不能移除不存在或正被改写的块 ' + key)
  }
  if (previous?.destination && meta.destination && meta.destination !== previous.destination) {
    const stale = [...state.values()].find(old =>
      !blocks.some(b => b.id === old.id) && (old.type === 'timeline' || old.type === 'map' ||
        (old.type === 'choices' && ['stay', 'transport', 'ticket'].includes(old.kind))))
    if (stale) throw new DraftError('目的地变更，请替换或移除旧地点、报价和时间轴，例如 ' + stale.id)
  }
  for (const next of blocks) state.set(next.id, materialise(next, state.get(next.id), book, now))
  for (const { blockId, optionId } of selections) {
    const chosen = state.get(blockId)
    if (chosen?.type !== 'choices' || !chosen.options.some(o => o.id === optionId)) {
      throw new DraftError('请检查 selections 中的 blockId 和 optionId')
    }
    state.set(blockId, { ...chosen, selectedId: optionId })
  }
  const ids = order ?? [...state.keys()]
  unique(ids, '排序 id')
  if (!ids.length || ids.length !== state.size || ids.some(k => !state.has(k))) {
    throw new DraftError('行程至少需要一个块，order 需包含当前全部块 id')
  }
  const page = PageSchema.parse({ ...previous, ...meta, blocks: ids.map(key => state.get(key)) })
  checkDates(page)
  if (previous && isDeepStrictEqual(JSON.parse(JSON.stringify(page)), JSON.parse(JSON.stringify(previous)))) {
    throw new DraftError('没有实际变更，请落实用户要求或追问所需信息', 'no_change')
  }
  return { reply, page }
}
