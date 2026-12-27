import type { Block, Option, Page } from './index.js'

type Choices = Extract<Block, { type: 'choices' }>
type Day = Extract<Block, { type: 'timeline' }>
type Stop = Day['items'][number]

function selected(group: Choices) {
  return group.options.find((o) => o.id === group.selectedId)
}

export function checkLink(page: Page, day: Day, id: string) {
  const group = page.blocks.find((b) => b.id === id)
  if (group?.type !== 'choices' || !['transport', 'stay'].includes(group.kind)) {
    return 'choiceId 必须指向同一页面的交通或住宿备选组'
  }
  const option = selected(group)
  if (!option) return '关联的备选组尚未选定方案，请先设置 selectedId'
  if (!day.date) return
  const start = option.departureAt?.slice(0, 10) || option.quote?.date
  if (!start) return
  if (group.kind === 'transport') {
    if (start !== day.date) return '所选班次的出发日期与日程日期不符'
  } else {
    const nights = option.quote?.nights
    const elapsed = (Date.parse(day.date) - Date.parse(start)) / 86_400_000
    if (elapsed < 0 || (nights && elapsed > nights)) return '日程日期不在所选酒店入住至退房的区间内'
  }
}

const clock = (value?: string) => value?.match(/^\d{4}-\d\d-\d\d[T ]([01]\d|2[0-3]):[0-5]\d/)?.[0].slice(11)
function span(value?: string) {
  const m = value
    ?.trim()
    .match(/^((?:[01]?\d|2[0-3]):[0-5]\d)(?:\s*(?:[-—–~～]|至)\s*((?:[01]?\d|2[0-3]):[0-5]\d))?$/)
  return m?.[1] ? ([m[1].padStart(5, '0'), (m[2] ?? m[1]).padStart(5, '0')] as const) : undefined
}

// Earlier versions embedded the train number and exact station times in prose.
// Bind only an unambiguous match, never a generic time or a place name alone.
function inferGroup(page: Page, day: Day, item: Stop, choices: Choices[]) {
  const times = span(item.time)
  const words = (item.title + ' ' + (item.note ?? '')).toUpperCase().match(/[A-Z0-9-]+/g) ?? []
  const matches = choices.filter((group) => {
    if (group.kind !== 'transport' || checkLink(page, day, group.id)) return false
    const o = selected(group)!
    const dep = clock(o.departureAt),
      arr = clock(o.arrivalAt)
    if (!dep || !arr || !day.date || !o.departureAt?.startsWith(day.date)) return false
    const number = o.title.toUpperCase()
    const named = /^(?=.*[A-Z])[A-Z0-9]{1,3}\d{1,6}$/.test(number) && words.some((word) => word === number)
    const exact = times && times[0] === dep && times[1] === arr
    const station = [o.origin, o.destination].some((place) => !!place && item.title.includes(place))
    return (named && (!times || times[0] === dep)) || (exact && station)
  })
  return matches.length === 1 ? matches[0] : undefined
}

function journeyTime(option: Option) {
  const dep = clock(option.departureAt),
    arr = clock(option.arrivalAt)
  const arrival = option.arrivalAt?.slice(0, 10)
  if (!dep || !arr) return dep
  return dep + '–' + (arrival !== option.departureAt?.slice(0, 10) ? arrival?.slice(5) + ' ' : '') + arr
}

function resolveStop(page: Page, day: Day, item: Stop, groups: Choices[]): Stop {
  const { conflict: _conflict, ...plain } = item
  const group = item.choiceId
    ? groups.find((g) => g.id === item.choiceId)
    : inferGroup(page, day, item, groups)
  if (!group) return plain
  const o = selected(group)
  if (!o) return plain
  if (group.kind === 'stay')
    return {
      choiceId: group.id,
      activity: item.activity,
      time: item.time,
      title: o.title,
      note: o.subtitle,
      point: o.point,
    }
  if (group.kind !== 'transport') return plain
  const route = [o.origin, o.destination].filter(Boolean).join(' → ')
  return {
    choiceId: group.id,
    time: journeyTime(o),
    title: [o.title, route].filter(Boolean).join(' · ').slice(0, 300),
    note: o.subtitle,
  }
}

export function resolveTimeline(page: Page, day: Day): Stop[] {
  const groups = page.blocks.filter((b): b is Choices => b.type === 'choices')
  const items = day.items.map((item) => resolveStop(page, day, item, groups))
  const short = (title: string) => Array.from(title).slice(0, 40).join('')
  items.forEach((item, i) => {
    if (!item.choiceId) return
    const group = groups.find((g) => g.id === item.choiceId)
    if (group?.kind !== 'transport') return
    const o = selected(group)
    if (!o) return
    const dep = clock(o.departureAt),
      arr = clock(o.arrivalAt)
    const before = items[i - 1],
      after = items[i + 1]
    const prev = span(before?.time),
      next = span(after?.time)
    const warnings: string[] = []
    if (dep && before && prev && prev[1] > dep) {
      warnings.push(
        '所选班次 ' + dep + ' 出发，早于前一项「' + short(before.title) + '」结束时间 ' + prev[1] + '。',
      )
    }
    if (
      arr &&
      after &&
      next &&
      (arr > next[0] || o.arrivalAt?.slice(0, 10) !== o.departureAt?.slice(0, 10))
    ) {
      warnings.push(
        '所选班次 ' +
          journeyTime(o)?.split('–').at(-1) +
          ' 到达，晚于后一项「' +
          short(after.title) +
          '」开始时间 ' +
          next[0] +
          '。',
      )
    }
    if (warnings.length) item.conflict = warnings.join('') + '请调整行程或改选班次。'
  })
  return items
}
