import { maxTransportOptions, type Block, type Option } from '@travel/domain'

import { historicalQuote } from './quotes.js'
import { transportInfo } from './transport.js'
import { dayOf, key, row, rows, strings, text, type Row, type Warnings } from './values.js'

type Group = Extract<Block, { type: 'choices' }>
type Kind = 'stay' | 'ticket' | 'transport'

function slot(segment: Row): string {
  const window = row(segment.window)
  const route = [text(segment.origin), text(segment.destination)]
  return JSON.stringify([
    ...route, dayOf(segment.date), text(segment.kind), text(segment.label),
    text(window.notBefore), text(window.notAfter),
    !route.every(Boolean) && key(segment.id),
  ])
}

function segments(trip: Row, warnings: Warnings): Row[] {
  const list = rows(trip.segments)
  if (!list.length) {
    // Legacy options stored each leg's date and direction in its own offers.
    return ['outbound', 'return'].flatMap(name => {
      const offers = rows(row(trip.options)[name])
      if (!offers.length) return []
      const chosen = row(trip.chosen)[name]
      const picked = key(row(chosen).id) || key(chosen)
      const sample = offers.find(item => key(item.id) === picked) || offers[0]
      return [{
        id: name, offers, chosen_id: picked, label: name === 'outbound' ? '去程' : '返程',
        date: dayOf(sample.dep_at), origin: sample.origin, destination: sample.destination,
      }]
    })
  }

  // Old open_draft appended a new index=0 batch when republishing the same ID,
  // including after a change of destination or dates. The last batch is current.
  const start = Math.max(0, list.findLastIndex(s => s.index === 0))
  if (start) warnings.add('已排除重新发布前的旧交通段')
  const active = new Map<string, Row>()
  const previousChoice = new Map<string, string>()
  for (const [index, segment] of list.entries()) {
    const signature = slot(segment)
    const oldChoice = previousChoice.get(signature)
    const choice = key(segment.chosen_id)
    if (choice) previousChoice.set(signature, choice)
    if (index < start) continue
    if (active.has(signature)) warnings.add('重复交通段已合并，保留最后一次查询')
    active.set(signature, { ...segment, previousChoice: oldChoice })
  }
  return [...active.values()]
}

function toOption(
  item: Row, id: string, kind: Kind, segment: Row, warnings: Warnings,
): Option {
  const date = kind === 'transport' ? dayOf(item.dep_at) || dayOf(segment.date) : dayOf(item.checkInDate)
  const title = text(item.title) || text(item.name) || text(item.productName)
  const transport = kind === 'transport' ? transportInfo(item) : undefined
  const subtitle = [
    text(item.subtitle), text(item.seat_class), !transport?.durationMinutes && text(item.duration_text),
    text(item.area) || text(item.address), text(item.productName) !== title && text(item.productName),
  ].filter(Boolean).join(' · ')
  const description = [text(item.reason), text(item.note), text(item.seats_summary)].filter(Boolean).join(' · ')
  return {
    id, title, subtitle: subtitle || undefined, description: description || undefined,
    recommended: item.rank === 1 || item.recommended === true,
    quote: historicalQuote(item, kind, date, segment.queried_at, warnings),
    departureAt: text(item.dep_at) || undefined, arrivalAt: text(item.arr_at) || undefined,
    origin: text(item.origin) || text(segment.origin) || undefined,
    destination: text(item.destination) || text(segment.destination) || undefined,
    ...(transport ?? { tags: strings(item.tags) }),
  }
}

export function group(
  kind: Kind, segment: Row, id: string, title: string, wanted: string, warnings: Warnings,
): Block {
  const candidates = rows(segment.offers)
  const options = new Map<string, Option>()
  const reserved = new Set(candidates.map(item => key(item.id)))
  let sequence = 0
  function fallbackId(): string {
    let value: string
    do { value = 'legacy-option-' + ++sequence } while (reserved.has(value))
    return value
  }
  const date = dayOf(segment.date)
  let selectedId: string | undefined
  const selected = wanted || key(candidates.find(item => item.selected === true)?.id) || key(segment.previousChoice)
  for (const item of candidates) {
    const departure = dayOf(item.dep_at)
    if (kind === 'transport' && date && departure && date !== departure) {
      warnings.add('已排除与交通段日期不符的旧班次')
      continue
    }
    const oldId = key(item.id)
    const optionId = oldId && oldId.length <= 180 ? oldId : fallbackId()
    const option = toOption(item, optionId, kind, segment, warnings)
    if (!option.title) {
      warnings.add('缺少名称的选项已忽略')
      continue
    }
    if (options.has(optionId)) warnings.add('同组重复选项已合并')
    options.set(optionId, option)
    if ((selected && oldId === selected) || (!selected && !selectedId && item.selected === true)) {
      selectedId = optionId
    }
  }
  if (selected && !selectedId) warnings.add('原先选择的选项已失效，请重新选择')
  if (!options.size) return { type: 'text', id, title, text: '旧记录没有可用候选，请重新查询。' }

  // Do not split a group into independent sets: that would make alternatives additive.
  let visible = [...options.values()]
  const limit = kind === 'transport' ? maxTransportOptions : 100
  if (visible.length > limit) {
    warnings.add('候选超过 ' + limit + ' 条，优先保留已选和推荐项')
    const weight = (item: Option) => item.id === selectedId ? 2 : Number(item.recommended)
    visible = visible.sort((a, b) => weight(b) - weight(a)).slice(0, limit)
  }
  return { type: 'choices', kind, id, title, selectedId, options: visible } satisfies Group
}

export function choiceBlocks(trip: Row, warnings: Warnings): Block[] {
  const decision = rows(trip.decisions).at(-1)
  const saved = row(decision?.selected)
  const blocks = segments(trip, warnings).map((segment, index) => {
    const route = [text(segment.origin), text(segment.destination)].filter(Boolean).join(' → ')
    const role = text(segment.label).replace(/^outbound$/, '去程').replace(/^return$/, '返程')
    const title = [...new Set([role, route, dayOf(segment.date)].filter(Boolean))].join(' · ') || '交通'
    const fromDecision = key(saved[key(segment.id)])
    const wanted = trip.status === 'confirmed' && fromDecision ? fromDecision : key(segment.chosen_id) || fromDecision
    return group('transport', segment, 'legacy-segment-' + (index + 1), title, wanted, warnings)
  })

  const options = row(trip.options)
  for (const [kind, title, name] of [['stay', '住宿', 'hotels'], ['ticket', '门票', 'tickets']] as const) {
    const items = rows(trip[name] ?? options[name])
    if (!items.length) continue
    const chosen = row(trip.chosen)[name]
    const wanted = key(row(chosen).id) || key(chosen) || key(saved[name])
    blocks.push(group(kind, { offers: items }, 'legacy-' + name, title, wanted, warnings))
  }
  return blocks
}
