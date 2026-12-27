import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { maxTransportOptions, validatePage, type AgentResult, type Block, type Option, type Page, type Point } from '@travel/domain'
import { lookupPoint, retainedStops } from './locations.js'
import { cityName, type EvidenceBook } from './evidence.js'
import { InvalidConnection, matchingTransport, separateOption } from './matching-transport.js'
import { flightTimeCorrections } from './flight-times.js'

// Prices belong in structured fields so changing a choice never leaves stale totals in prose.
const text = z.string().trim().min(1).max(4000)
  .refine(s => !/(?:[¥￥$€£]|(?:CNY|USD|EUR|JPY)\s*)\s*\d|\d[\d.,]*\s*(?:元|块钱|美元|人民币|CNY|USD|EUR|JPY)|https?:\/\//iu.test(s),
    '请删除正文里的金额和链接，只在选项中引用报价或填写独立估算')
const title = text.max(300)
const id = z.string().trim().min(1).max(180)
const ref = z.string().regex(/^q\d+\.\d+(?:\.s\d+)?$/)
const place = z.string().regex(/^(?:q\d+\.\d+(?:\.s\d+)?|p[1-9]\d{0,2}\.[1-9]\d{0,2})$/)
const shared = { id, title }
const option = z.strictObject({
  id, ref: ref.optional(), title: title.optional(), subtitle: text.optional(),
  separateRefs: z.array(ref).length(2).describe('只用于分开出票的同日两段国内直飞，按顺序给两个 ref。同一机场至少留两小时。供应商直接返回的中转用单个 ref。').optional(),
  description: text.describe('只补充有据可查的差异，如票种适用人群。班次默认省略，不复述时刻、余量或卡片已有的信息。').optional(),
  recommended: z.boolean().optional(),
  estimate: z.strictObject({
    amount: z.number().min(0).max(1e9), currency: z.string().regex(/^[A-Z]{3}$/),
    basis: z.enum(['person', 'group']), note: title,
  }).optional(),
})

const block = z.discriminatedUnion('type', [
  z.strictObject({ ...shared, type: z.literal('text'), text }),
  z.strictObject({ ...shared, type: z.literal('map'), pointRefs: z.array(place).min(1).max(150) }),
  z.strictObject({ ...shared, type: z.literal('timeline'),
    date: z.iso.date().describe('当天的当地日期。多日行程按日期拆分 timeline，每天按时间先后排列。').optional(),
    items: z.array(z.strictObject({
      time: text.max(40).optional(), title,
      note: text.describe('只补充实用信息，如换乘缓冲、预约限制或备用路线。').nullish(),
      pointRef: place.nullish(),
      choiceId: id.describe('关联同页 transport 或 stay 的 choices 块 id。班次与酒店信息随所选方案变化。').optional(),
    })).min(1).max(100) }),
  z.strictObject({ ...shared, type: z.literal('choices'),
    kind: z.enum(['transport', 'stay', 'ticket', 'plan', 'other']),
    seatClass: z.string().trim().min(1).max(24).describe('仅限指定火车席别时填写，须与引用的实际席别一致，例如一等座。系统补齐该席别可选班次。').optional(),
    selectionOnly: z.boolean().describe('仅当用户明确要求限量，或存在工具无法过滤的额外条件时设为 true。否则系统补齐同一查询方向全部交通结果。').optional(),
    options: z.array(option).min(1).max(100)
      .describe('交通默认给每个出发地、方向和所需方式至少一个 ref，系统补齐该批匹配项。标记推荐即可。去返程分组。'),
    selectedId: id.optional() }),
  z.strictObject({ ...shared, type: z.literal('checklist'), removeItemIds: z.array(id).max(100).optional(),
    items: z.array(z.strictObject({ id, text: title, checked: z.boolean().optional() })).min(1).max(100) }),
  z.strictObject({ ...shared, type: z.literal('budget'), note: text.optional() }),
])

export const publish = z.strictObject({
  reply: text.max(1000).describe('默认用一句话说结果，修订只说变化和必要影响。查票时只说所列候选能支持的取舍或缺口，不逐班复述航司、时刻、核价状态，不按卡片位置指代班次。'),
  title: title.describe('短标题，如「杭州慢游」。').optional(),
  subtitle: text.describe('可省略。不要复述日期、人数或主标题。').optional(),
  summary: text.describe('仅在有重要取舍时写一句，避免逐日概述。纯查票默认省略，具体差异写在选项内。').optional(),
  destination: title.optional(), startDate: z.iso.date().optional(), endDate: z.iso.date().optional(),
  travellers: z.number().int().min(1).max(100).optional(), warnings: z.array(title).max(100).optional(),
  blocks: z.array(block).max(100)
    .describe('只查交通且有候选时，先列交通 choices 再列 budget，默认省略说明和时间轴。修订只提交改动的块。')
    .optional(),
  removeBlockIds: z.array(id).max(100).optional(),
  order: z.array(id).max(100).optional(),
  selections: z.array(z.strictObject({ blockId: id, optionId: id })).max(100).optional(),
})
// Older clients may echo system-computed fields. Recompute them from the
// user's selections, without advertising these fields as model inputs.
function withoutDerivedFields(value: unknown) {
  if (!value || typeof value !== 'object' || !('blocks' in value) || !Array.isArray(value.blocks)) return value
  return { ...value, blocks: value.blocks.map(item => {
    if (item?.type === 'timeline' && Array.isArray(item.items)) {
      return { ...item, items: item.items.map((stop: unknown) => {
        if (!stop || typeof stop !== 'object' || !('conflict' in stop)) return stop
        const { conflict: _conflict, ...rest } = stop
        return rest
      }) }
    }
    if (item?.type !== 'choices') return item
    const { quantity: _quantity, ...rest } = item
    return rest
  }) }
}

type Choices = Extract<Block, { type: 'choices' }>
function clearLegacyQuantity(block: Block, travellersChanged: boolean): Block {
  if (block.type !== 'choices' || block.quantity == null) return block
  if (!travellersChanged && block.kind !== 'stay' &&
      block.options.every(o => o.quote?.basis === 'person' || o.quote?.basis === 'ticket')) return block
  const { quantity: _quantity, ...rest } = block
  return rest
}

export const ask = z.strictObject({
  question: text.max(1000).describe('一句口语化的开放问题。不预设出行目的，不列选项或示例，不复述已知信息，问完即止。'),
})
const paging = {
  keyword: z.string().max(100).optional(),
  offset: z.number().int().min(0).max(maxTransportOptions * 4).optional(),
}
export const review = z.strictObject({ queryId: z.string().regex(/^q\d+$/), ...paging })
export const readBlock = z.strictObject({ blockId: id, ...paging })

/** Validation errors are returned only to the model. Never echo third-party payloads here. */
export class DraftError extends Error {
  constructor(message: string, readonly kind = 'invalid_arguments') { super(message) }
}

function unique(ids: string[], label: string) {
  if (new Set(ids).size !== ids.length) throw new DraftError(label + ' 不可重复')
}

function resolveOption(
  item: z.infer<typeof option>,
  kind: Choices['kind'],
  book: EvidenceBook,
  now: string,
): Option {
  if (item.separateRefs) {
    if (kind !== 'transport' || item.ref || item.estimate) {
      throw new DraftError('separateRefs 仅用于分开出票的两段机票，不能同时指定 ref 或 estimate')
    }
    const [first, second] = item.separateRefs.map(key => book.get(key))
    try {
      return { ...separateOption(first, second), id: item.id, description: item.description, recommended: item.recommended }
    } catch (error) {
      throw new DraftError(error instanceof Error ? error.message : '两段不能衔接', 'invalid_connection')
    }
  }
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

function location(book: EvidenceBook, key: string, prior: Page | null, map = false): Point {
  const point = key.startsWith('p') ? lookupPoint(prior, key, map) : book.get(key)?.option.point
  if (!point) throw new DraftError('地点 ' + key + ' 没有有效坐标，请查地图或移除引用', 'missing_point')
  return point
}

function materialise(
  input: z.infer<typeof block>, previous: Block | undefined, book: EvidenceBook, now: string, prior: Page | null,
): Block {
  switch (input.type) {
    case 'map':
      return { type: 'map', id: input.id, title: input.title, points: input.pointRefs.map(key => location(book, key, prior, true)) }
    case 'timeline': {
      const saved = retainedStops(prior ? previous : undefined, input)
      return { ...input, items: input.items.map(({ pointRef, note, ...item }) => {
        // A linked stop's title becomes the supplier name. Keep its purpose (e.g. bag drop)
        // separately so changing hotels never loses the reason for this visit.
        if (item.choiceId) return { ...item, activity: item.title }
        const old = saved.get(item.title)
        const point = pointRef ? location(book, pointRef, prior) : pointRef === null ? undefined : old?.point
        const sameLocation = pointRef === undefined || isDeepStrictEqual(point, old?.point)
        const retained = sameLocation && old?.time === item.time ? old?.note : undefined
        return { ...item, point, note: note === undefined ? retained : note ?? undefined }
      }) }
    }
    case 'checklist': {
      unique(input.items.map(item => item.id), '清单项 id')
      const old = previous?.type === 'checklist' ? previous.items : []
      const items = new Map(old.map(item => [item.id, item]))
      for (const key of input.removeItemIds ?? []) {
        if (!items.delete(key) || input.items.some(item => item.id === key)) throw new DraftError('清单移除项不存在或正被改写')
      }
      for (const item of input.items) {
        // The user's progress belongs to the stable checklist entry, even if the
        // model resubmits a full list with default unchecked values.
        const existing = items.get(item.id) ?? old.find(o => items.has(o.id) && o.text === item.text)
        const key = existing?.id ?? item.id
        items.set(key, { ...item, id: key, checked: existing?.checked ?? item.checked ?? false })
      }
      return { type: 'checklist', id: input.id, title: input.title, items: [...items.values()] }
    }
    case 'choices': {
      unique(input.options.map(item => item.id), '同一组的选项 id')
      unique(input.options.flatMap(item => item.ref ? [item.ref] : item.separateRefs ? [item.separateRefs.join('/')] : []), '同一组的报价 ref')
      const segments = new Set(input.options.flatMap(o => o.separateRefs ?? []))
      if (input.options.some(o => o.ref && segments.has(o.ref))) {
        throw new DraftError('分开出票的中转航段不能单独当作全程备选，请只保留 separateRefs', 'invalid_connection')
      }
      const ranked = input.options.map(item => resolveOption(item, input.kind, book, now))
      const { selectionOnly, seatClass, ...block } = input
      if (seatClass && (input.kind !== 'transport' || !ranked.some(o => o.transportMode === 'train') ||
        input.options.some((item, i) => ranked[i]?.transportMode === 'train' &&
          (!item.ref || book.get(item.ref)?.seatClass !== seatClass)))) {
        throw new DraftError('seatClass 必须与火车报价席别一致，请核对 ref 或 alternateSeats。', 'invalid_ref')
      }
      const prior = previous?.type === 'choices' ? previous.selectedId : undefined
      let options = ranked
      if (input.kind === 'transport' && !selectionOnly) {
        try {
          options = matchingTransport(book, input.options, ranked, previous?.type === 'choices' ? previous.options : [], input.selectedId ?? prior, seatClass)
        } catch (error) {
          if (error instanceof InvalidConnection) throw new DraftError(error.message, 'invalid_connection')
          throw error
        }
      }
      const selectedId = input.selectedId
        ?? options.find(item => item.id === prior)?.id
        ?? options.find(item => item.recommended)?.id
        ?? options[0]!.id
      if (!options.some(o => o.id === selectedId)) throw new DraftError(input.id + ' 的 selectedId 必须是该组的选项 id')
      return { ...block, options, selectedId }
    }
    default:
      return input
  }
}

function dayAfter(date: string, nights: number) {
  const day = new Date(date)
  day.setUTCDate(day.getUTCDate() + nights)
  return day.toISOString().slice(0, 10)
}

function staleBlock(previous: Page, patch: Partial<Page>, block: Block) {
  const destinationChanged = patch.destination && previous.destination && patch.destination !== previous.destination
  if (block.type === 'timeline' || block.type === 'map') return destinationChanged
  if (block.type !== 'choices') return false
  if (destinationChanged && (['stay', 'transport', 'ticket'].includes(block.kind)
      || block.options.some(o => o.quote || o.point))) return true
  const startChanged = patch.startDate && patch.startDate !== previous.startDate
  const endChanged = patch.endDate && patch.endDate !== previous.endDate
  if (!startChanged && !endChanged) return false
  // On a one-day ticket page, both legs touch the old end date. Extending the
  // trip affects the return, but not a verified leg into the destination.
  const extendedCity = block.kind === 'transport' && !startChanged && previous.startDate &&
    previous.startDate === previous.endDate && patch.endDate && patch.endDate > previous.endDate
    ? cityName(previous.destination ?? patch.destination) : undefined
  return block.options.some(item => {
    // Date-independent choices and unaffected intermediate legs need not be regenerated.
    const q = item.quote
    if (q?.status === 'estimate') return true
    if (!['stay', 'transport', 'ticket'].includes(block.kind)) return false
    const from = item.departureAt?.slice(0, 10) || q?.date
    if (!from || (block.kind === 'ticket' && q?.status !== 'quoted')) return true
    if (extendedCity && item.transportLeg?.destinationCity === extendedCity &&
        from === previous.startDate && q?.date === from) return false
    const to = block.kind === 'stay' && q?.nights ? dayAfter(from, q.nights) : from
    return (startChanged && from === previous.startDate) || (endChanged && to === previous.endDate)
  })
}

function oppositeLegs(a?: Option, b?: Option) {
  return !!a?.transportLeg && !!b?.transportLeg &&
    a.transportLeg.originCity === b.transportLeg.destinationCity &&
    a.transportLeg.destinationCity === b.transportLeg.originCity
}

// Check only newly authored prose. A later edit must not be blocked by a
// previously saved explanation or by provider text in a materialised option.
function checkFlightTimes(draft: z.infer<typeof publish>, book: EvidenceBook, previous: Page | null) {
  const fields = [draft.reply, draft.title, draft.subtitle, draft.summary, ...(draft.warnings ?? [])]
  for (const block of draft.blocks ?? []) {
    fields.push(block.title)
    if (block.type === 'text') fields.push(block.text)
    if (block.type === 'budget') fields.push(block.note)
    if (block.type === 'choices') fields.push(...block.options.flatMap(item =>
      item.ref ? [item.description] : [item.title, item.subtitle, item.description, item.estimate?.note]))
    if (block.type === 'timeline') fields.push(...block.items.flatMap(item => [item.title, item.note ?? undefined]))
    if (block.type === 'checklist') fields.push(...block.items.map(item => item.text))
  }
  const errors = flightTimeCorrections(fields.join('\n'), book, previous)
  if (errors.length) {
    throw new DraftError('起飞和到达时刻写反了。请核对中转时间，改正或省略时刻。' + errors.slice(0, 6).join('。'), 'flight_time')
  }
}

// Cards are sortable. A position-specific claim like “前两班的价格已核实”
// is misleading when every displayed fare is verified, even before sorting.
function checkFareSummary(page: Page, reply: string, summary?: string) {
  if (page.blocks.some(b => b.type !== 'budget' && !(b.type === 'choices' && b.kind === 'transport'))) return
  const fares = page.blocks.flatMap(b => b.type === 'choices' ? b.options : [])
  if (fares.length < 2 || !fares.every(o => o.quote?.status === 'quoted')) return
  const position = /[前后第]\s*[一二两三四五六七八九十\d]+\s*(?:班|趟|个选项)/u
  const clauses = [reply, summary].join('\n').split(/[，。！？；\n]/u)
  if (clauses.some(s => position.test(s) && /(?:价格|票价|报价|核价)/u.test(s) && s.includes('核'))) {
    throw new DraftError('所列候选全部已有核价，卡片排序可变。沿用现有 ref，去掉按位置复述的报价和航司，简短说明实际取舍。', 'fare_summary')
  }
}

// Check newly written activities only. Changes to a selected service can create
// conflicts in an existing day, which the interactive timeline shows separately.
function checkDayOrder(day: Extract<Block, { type: 'timeline' }>) {
  let last = ''
  for (const stop of day.items) {
    if (stop.choiceId && !stop.activity) {
      // A journey can cross midnight or time zones.
      last = ''
      continue
    }
    const start = stop.time?.match(/^([01]?\d|2[0-3]):[0-5]\d(?=$|\s|[-—–~～至])/u)?.[0].padStart(5, '0')
    if (!start) continue
    if (start < last) {
      throw new DraftError(day.id + ' 的 ' + day.date + ' 日程中，' + last + ' 后又排了 ' + start +
        '。请按时间先后排列，跨日活动按日期拆分 timeline，保留已有选择和地点。', 'day_order')
    }
    last = start
  }
}

function checkDates(page: Page, edited: Set<string>) {
  const outside = (value?: string) => value && ((page.startDate && value < page.startDate) ||
    (page.endDate && value > page.endDate))
  const occupied = new Map<string, string>()
  function reserve(blockId: string, key: string) {
    const other = occupied.get(key)
    if (other && other !== blockId) {
      throw new DraftError(other + ' 和 ' + blockId + ' 包含相同日期的重复费用。请沿用旧块 id 或将备选项放在一个 choices 内', 'duplicate_charge')
    }
    occupied.set(key, blockId)
  }
  for (const b of page.blocks) {
    if (b.type === 'timeline') {
      if (outside(b.date)) throw new DraftError(b.id + ' 的日期超出了行程范围')
      if (edited.has(b.id) && b.date && page.endDate && b.date < page.endDate) checkDayOrder(b)
    }
    if (b.type !== 'choices') continue
    const directions = new Set<string>()
    if (b.kind === 'transport') for (const { transportLeg } of b.options) {
      if (transportLeg) directions.add(JSON.stringify([transportLeg.originCity, transportLeg.destinationCity]))
    }
    for (const o of b.options) {
      const q = o.quote
      const departure = o.departureAt?.slice(0, 10)
      if (outside(departure) || outside(q?.visitDate) || ((q?.status === 'quoted' || b.kind === 'stay') && outside(q?.date))) {
        throw new DraftError(b.id + ' 中有旧日期的班次或报价，请按新日期重新查询并替换该块，或移除', 'stale_price')
      }
      if (b.kind === 'stay' && q?.date && q.nights) {
        if (outside(dayAfter(q.date, q.nights))) {
          throw new DraftError(b.id + ' 的退房时间超出行程日期，需重新核实入住晚数', 'stale_price')
        }
        // [check-in, checkout) so moving to a new city on checkout day is valid.
        for (let n = 0; n < q.nights; n++) reserve(b.id, 'stay/' + dayAfter(q.date, n))
      }
      if (b.kind === 'transport' && departure) {
        const route = o.origin && o.destination ? [o.origin, o.destination] : [o.title, o.departureAt]
        reserve(b.id, JSON.stringify(['transport', departure, ...route]))
        if (o.transportMode === 'flight') {
          const segments = o.flightSegments ?? [{ flightNumber: o.title, departureAt: o.departureAt }]
          for (const leg of segments) {
            if (leg.departureAt) reserve(b.id, JSON.stringify(['flight', leg.flightNumber, leg.departureAt]))
          }
        }
        // Station pairs can differ between alternatives, e.g. 北京南 → 上海虹桥 and PEK → SHA.
        if (o.transportLeg && q?.date === departure) {
          const { originCity, destinationCity } = o.transportLeg
          reserve(b.id, JSON.stringify(['transport-cities', departure, originCity, destinationCity]))
          if (directions.has(JSON.stringify([destinationCity, originCity]))) {
            throw new DraftError(b.id + ' 同时包含去程和返程，请分成两个 choices 分别选择和计费', 'mixed_directions')
          }
        }
      }
      if (b.kind === 'ticket' && q?.evidenceId && (q.visitDate || q.date)) {
        reserve(b.id, JSON.stringify(['ticket', q.visitDate || q.date, q.evidenceId]))
      }
    }
  }
}

// A stable ID may be reused for fresh offers. Repurposing it must also update
// any dependent timeline, even if the replacement passes structural validation.
function checkRetainedLinks(previous: Page, page: Page, changed: Set<string>) {
  const before = new Map(previous.blocks.map(block => [block.id, block]))
  const after = new Map(page.blocks.map(block => [block.id, block]))
  for (const day of previous.blocks) {
    if (day.type !== 'timeline' || changed.has(day.id) || !after.has(day.id)) continue
    for (const { choiceId } of day.items) {
      if (!choiceId || !changed.has(choiceId)) continue
      const a = before.get(choiceId)
      const b = after.get(choiceId)
      if (a?.type !== 'choices' || b?.type !== 'choices') continue
      const old = a.options.find(o => o.id === a.selectedId)
      const next = b.options.find(o => o.id === b.selectedId)
      const reversed = a.kind === 'transport' && (oppositeLegs(old, next) ||
        (old?.origin && old.destination && old.origin !== old.destination &&
          old.origin === next?.destination && old.destination === next.origin))
      if (a.kind !== b.kind || reversed) {
        throw new DraftError('备选组 ' + choiceId + ' 的用途或方向已变，请同步更新日程 ' + day.id +
          ' 的 choiceId 和安排，或沿用原有用途。', 'stale_choice')
      }
    }
  }
}

/** Patch an isolated copy. Missing fields and untouched blocks always retain the previous value. */
export function composePage(args: unknown, previous: Page | null, book: EvidenceBook, now: string): AgentResult {
  const draft = publish.parse(withoutDerivedFields(args))
  const { reply, blocks = [], order, removeBlockIds = [], selections = [], ...meta } = draft
  if (!previous && (!meta.title || !blocks.length)) throw new DraftError('初次生成需要 title 和非空 blocks')
  unique(blocks.map(b => b.id), '块 id')
  unique(removeBlockIds, '要移除的块 id')
  unique(selections.map(s => s.blockId), '要选择的块 id')

  const travellersChanged = meta.travellers != null && meta.travellers !== previous?.travellers
  const state = new Map(previous?.blocks.map(b => [b.id, clearLegacyQuantity(b, travellersChanged)]))
  for (const key of removeBlockIds) {
    if (!state.delete(key) || blocks.some(b => b.id === key)) throw new DraftError('不能移除不存在或正被改写的块 ' + key)
  }
  if (previous) {
    const stale = [...state.values()].filter(old =>
      !blocks.some(b => b.id === old.id) && staleBlock(previous, meta, old))
    if (stale.length) throw new DraftError('目的地或日期已变，请重新核实并替换或移除受影响的旧块 ' +
      stale.map(b => b.id).join('、'), 'stale_price')
  }
  const prior = meta.destination && meta.destination !== previous?.destination ? null : previous
  for (const next of blocks) state.set(next.id, materialise(next, state.get(next.id), book, now, prior))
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
  const page = validatePage({ ...previous, ...meta, blocks: ids.map(key => state.get(key)) })
  if (previous) checkRetainedLinks(previous, page, new Set([
    ...blocks.map(b => b.id), ...selections.map(s => s.blockId),
  ]))
  checkDates(page, new Set(blocks.map(b => b.id)))
  if (previous && isDeepStrictEqual(JSON.parse(JSON.stringify(page)), JSON.parse(JSON.stringify(previous)))) {
    throw new DraftError('没有实际变更，请落实用户要求或追问所需信息', 'no_change')
  }
  checkFareSummary(page, reply, meta.summary)
  checkFlightTimes(draft, book, previous)
  return { reply, page }
}
