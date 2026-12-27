import type { Page } from '@travel/domain'
import type { EvidenceBook } from './evidence.js'

// Match only a flight number immediately followed by a local clock and an
// explicit direction. In particular, "12:40 到 14:40" is a time range.
const claim = /\b([A-Z0-9]{2} *\d{1,4}[A-Z]?)\b *(?:[（(:：] *)?([01]?\d|2[0-3])[:：]([0-5]\d) *(起飞|出发|抵达|落地|到达|到(?! *(?:\d|次日|翌日|第二天|机场|航站楼)))/giu
const code = (value: string) => value.replace(/ /g, '').toUpperCase()
const localMinute = (value?: string) =>
  value?.match(/^\d{4}-\d\d-\d\d[T ]([01]\d|2[0-3]):[0-5]\d/)?.[0].replace('T', ' ')

export function flightTimeCorrections(prose: string, book: EvidenceBook, previous: Page | null) {
  const claims = [...prose.matchAll(claim)]
  if (!claims.length) return []

  // A rejected transfer can be mentioned in prose without its own card.
  // Never infer a segment time from a multi-flight offer or choose between
  // conflicting schedules for the same number on different dates.
  const times = new Map<string, { from: string; to: string } | null>()
  const prior = previous?.blocks.flatMap(b => b.type === 'choices' && b.kind === 'transport'
    ? b.options.filter(o => o.transportMode === 'flight') : []) ?? []
  const legs = [...book.flights(), ...prior].flatMap(o => o.flightSegments?.map(s => ({
    flightNumber: s.flightNumber, departureAt: s.departureAt, arrivalAt: s.arrivalAt,
  })) ?? [{ flightNumber: o.title, departureAt: o.departureAt, arrivalAt: o.arrivalAt }])
  for (const flight of legs) {
    const number = code(flight.flightNumber)
    const from = localMinute(flight.departureAt)
    const to = localMinute(flight.arrivalAt)
    const other = times.get(number)
    if (!from || !to || other === null || (other && (other.from !== from || other.to !== to))) {
      times.set(number, null)
    } else {
      times.set(number, { from, to })
    }
  }

  const corrections = new Set<string>()
  for (const [, raw, hour, minute, verb] of claims) {
    const number = code(raw!)
    const schedule = times.get(number)
    if (!schedule) continue
    const { from, to } = schedule
    const time = hour!.padStart(2, '0') + ':' + minute
    const departing = verb === '起飞' || verb === '出发'
    if (from.slice(11) !== to.slice(11) && time === (departing ? to : from).slice(11)) {
      corrections.add(number + ' ' + from + ' 起飞、' + to + ' 到达')
    }
  }
  return [...corrections]
}
