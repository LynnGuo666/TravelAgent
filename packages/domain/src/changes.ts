import type { Block, Option, Page } from './index.js'

export type RevisionChange = {
  kind: 'added' | 'removed' | 'changed' | 'moved'
  label: string
  detail?: string
  blockId?: string
}

type Revision = { page: Page; confirmed: boolean }
type Choices = Extract<Block, { type: 'choices' }>
type Timeline = Extract<Block, { type: 'timeline' }>
type List = Extract<Block, { type: 'checklist' }>
const types = {
  text: '说明',
  map: '地图',
  timeline: '日程',
  choices: '备选方案',
  checklist: '清单',
  budget: '预算',
}

// A fresh observation or a rotating booking URL alone does not change a plan.
// Stable property order also makes results independent of the database driver.
function fingerprint(value: unknown) {
  return JSON.stringify(value, (key, item) => {
    if (key === 'observedAt' || key === 'evidenceId' || key === 'url') return undefined
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((k) => [k, item[k]]),
    )
  })
}

function caption(text = '', limit = 30) {
  const chars = Array.from(
    text
      .replace(/(?:https?:\/\/|www\.|\/t\/|[?&](?:k|token)=)\S+/gi, '[链接]')
      .replace(/(?:bearer\s+|(?:token|key|secret)\s*[=:]\s*)\S+|[\w-]{20,}/gi, '[已隐藏]')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('')
}

const delta = (a?: string, b?: string) => (a === b ? '内容更新' : (a || '未设置') + ' → ' + (b || '未设置'))
const parts = (...pieces: (string | false | undefined)[]) => pieces.filter(Boolean).join(' · ')

function dateRange({ startDate, endDate }: Page) {
  if (startDate && endDate) return startDate === endDate ? startDate : startDate + ' 至 ' + endDate
  return startDate ? startDate + ' 出发' : endDate ? endDate + ' 返程' : ''
}

function optionLabel(option?: Option) {
  if (!option) return '未选择'
  const time = option.departureAt?.match(/[T ](\d\d:\d\d)/)?.[1]
  return [caption(option.title, 22), time].filter(Boolean).join(' ')
}

function selectedChange(a: Choices, b: Choices) {
  const old = a.options.find((o) => o.id === a.selectedId)
  const next = b.options.find((o) => o.id === b.selectedId)
  const from = optionLabel(old)
  const to = optionLabel(next)
  if (from !== to) return delta(from, to)
  if (a.selectedId !== b.selectedId) return '已选方案变更'
  if (old?.departureAt !== next?.departureAt || old?.arrivalAt !== next?.arrivalAt)
    return '出发或到达时间更新'
  if (fingerprint(old?.point) !== fingerprint(next?.point)) return '已选地点更新'
  if (fingerprint(old?.quote) !== fingerprint(next?.quote)) return '已选报价更新'
}

function choices(a: Choices, b: Choices) {
  const selection = selectedChange(a, b)
  const count = a.options.length !== b.options.length && `备选数量 ${a.options.length} → ${b.options.length}`
  const quantity = a.quantity !== b.quantity && '计价数量调整'
  const options = !selection && !count && fingerprint(a.options) !== fingerprint(b.options) && '备选方案更新'
  return parts(selection, count, quantity, options, a.kind !== b.kind && '方案类型调整')
}

function timeline(a: Timeline, b: Timeline) {
  const date = a.date !== b.date && delta(a.date, b.date)
  const old = a.items
  const next = b.items
  const conflictChange =
    old.some((o) => o.conflict) === next.some((o) => o.conflict)
      ? ''
      : next.some((o) => o.conflict)
        ? '出现时间冲突'
        : '时间冲突已解除'
  if (old.length !== next.length)
    return parts(date, `安排数量 ${old.length} → ${next.length}`, conflictChange)
  const changed = next.flatMap((after, i) => {
    const before = old[i]
    return before && fingerprint(after) !== fingerprint(before) ? [{ before, after }] : []
  })
  if (!changed[0]) return parts(date)
  const { before, after } = changed[0]
  const sameStops = changed.every(({ before, after }) => before.title === after.title)
  if (!sameStops) {
    const reordered =
      fingerprint(old.map((o) => o.title).sort()) === fingerprint(next.map((o) => o.title).sort())
    if (reordered) return parts(date, '调整停靠顺序', conflictChange)
    if (changed.length === 1)
      return parts(date, delta(caption(before.title), caption(after.title)), conflictChange)
  }
  const position = changed.some(({ before, after }) => fingerprint(before.point) !== fingerprint(after.point))
  const times = changed.some(({ before, after }) => before.time !== after.time)
  const detail = changed.length > 1 ? changed.length + ' 项安排' : caption(after.title)
  const change = parts(
    times && (changed.length === 1 ? delta(caption(before.time), caption(after.time)) : '时间调整'),
    position && '位置更新',
    conflictChange,
  )
  return parts(date, detail + ' ' + (change || '内容更新'))
}

function checklist(a: List, b: List) {
  const old = new Map(a.items.map((o) => [o.id, o]))
  const toggles = b.items.filter((o) => old.has(o.id) && old.get(o.id)?.checked !== o.checked)
  const count = a.items.length !== b.items.length && `事项数量 ${a.items.length} → ${b.items.length}`
  if (toggles[0] && toggles.length === 1)
    return parts(count, (toggles[0].checked ? '已完成「' : '取消勾选「') + caption(toggles[0].text) + '」')
  if (toggles.length) return parts(count, toggles.length + ' 项勾选状态变化')
  return count || (fingerprint(a.items) !== fingerprint(b.items) ? '清单内容或顺序更新' : '')
}

function describe(a: Block, b: Block) {
  if (a.type !== b.type) return delta(types[a.type], types[b.type])
  if (a.type === 'timeline' && b.type === 'timeline') return timeline(a, b)
  if (a.type === 'choices' && b.type === 'choices') return choices(a, b)
  if (a.type === 'checklist' && b.type === 'checklist') return checklist(a, b)
  if (a.type === 'map' && b.type === 'map') {
    if (a.points.length !== b.points.length) return `地图地点 ${a.points.length} → ${b.points.length} 个`
    if (fingerprint(a.points) !== fingerprint(b.points)) return '地点、位置或顺序更新'
    if (fingerprint(a.unlocated) !== fingerprint(b.unlocated)) return '待定位的住宿更新'
  }
  if (a.type === 'text' && b.type === 'text' && a.text !== b.text) return '正文更新'
  if (a.type === 'budget' && b.type === 'budget' && a.note !== b.note) return '预算备注更新'
  return ''
}

// Preserve a longest common subsequence of block IDs. Inserting a section or
// moving one day to the top should not label every following section as moved.
function movedBlocks(before: Block[], after: Block[]) {
  const order = new Map(before.map((block, i) => [block.id, i]))
  const shared = after.filter((block) => order.has(block.id))
  const moved = new Set(shared.map((block) => block.id))
  const longest: string[][] = []
  for (const { id } of shared) {
    const n = longest.findIndex((seq) => order.get(seq.at(-1)!)! > order.get(id)!)
    const k = n === -1 ? longest.length : n
    longest[k] = [...(longest[k - 1] ?? []), id]
  }
  for (const id of longest.at(-1) ?? []) moved.delete(id)
  return moved
}

export function compareRevisions(before: Revision, after: Revision): RevisionChange[] {
  const a = before.page,
    b = after.page
  const changes: RevisionChange[] = []
  function report(label: string, detail: string) {
    changes.push({ kind: 'changed', label, detail })
  }
  if (a.title !== b.title) report('行程标题', delta(caption(a.title), caption(b.title)))
  if (a.destination !== b.destination) report('目的地', delta(caption(a.destination), caption(b.destination)))
  if (dateRange(a) !== dateRange(b)) report('出行日期', delta(dateRange(a), dateRange(b)))
  const people = (n?: number) => (n ? n + ' 人' : undefined)
  if (a.travellers !== b.travellers) report('出行人数', delta(people(a.travellers), people(b.travellers)))
  if (a.subtitle !== b.subtitle || a.summary !== b.summary) report('行程简介', '简介内容更新')
  if (fingerprint(a.warnings ?? []) !== fingerprint(b.warnings ?? [])) report('出行提醒', '提醒内容更新')
  if (before.confirmed !== after.confirmed) report('确认状态', after.confirmed ? '已确认' : '待重新确认')

  const old = new Map(a.blocks.map((block) => [block.id, block]))
  const moved = movedBlocks(a.blocks, b.blocks)
  b.blocks.forEach((block, index) => {
    const blockId = block.id
    const label = caption(block.title) || types[block.type]
    const prev = old.get(blockId)
    if (!prev) {
      changes.push({ kind: 'added', label, blockId })
      return
    }
    old.delete(blockId)
    const detail = parts(
      prev.title !== block.title && '原名「' + caption(prev.title) + '」',
      describe(prev, block),
    )
    const position = moved.has(blockId) && `移至第 ${index + 1} 项`
    if (detail || position)
      changes.push({
        kind: detail ? 'changed' : 'moved',
        label,
        blockId,
        detail: parts(detail, position),
      })
  })
  for (const block of old.values()) {
    changes.push({ kind: 'removed', label: caption(block.title) || types[block.type], blockId: block.id })
  }
  return changes
}
