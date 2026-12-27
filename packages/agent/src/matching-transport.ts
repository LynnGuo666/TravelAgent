import { createHash } from 'node:crypto'
import type { Option } from '@travel/domain'
import type { Evidence, EvidenceBook, EvidenceGroup } from './evidence.js'
import { combineSeparateFlights } from './separate-flights.js'

type Reference = { ref?: string; separateRefs?: string[] }
type Pair = { first: EvidenceGroup; second: EvidenceGroup; query: EvidenceGroup['query']; selected: Option[] }

const pairKey = (a: EvidenceGroup, b: EvidenceGroup) => [a.queryId, a.field, b.queryId, b.field].join('/')
const carrier = (number: string) => number.slice(0, 2).toUpperCase()

export class InvalidConnection extends Error {}

/** Use the provider's itinerary as the identity, never the supplier's row or the model's id. */
function itinerary(o: Option) {
  if (!o.transportMode || !o.departureAt || !o.arrivalAt) return
  return JSON.stringify([o.transportMode, o.title, o.departureAt, o.arrivalAt,
    o.transportLeg?.originCity, o.transportLeg?.destinationCity,
    o.transportMode === 'train' ? [o.origin, o.destination, o.subtitle,
      ...(o.tags?.filter(tag => /换乘|同车分段|换站/.test(tag)) ?? [])] : undefined,
    o.separateTickets, o.flightSegments?.map(s => [s.flightNumber, s.departureAt, s.arrivalAt])])
}

function betterPrice(next: Option, old: Option) {
  const a = next.quote, b = old.quote
  if (!a || a.status !== 'quoted' || a.amount == null) return false
  return !b || b.status !== 'quoted' || b.amount == null ||
    (a.currency === b.currency && a.basis === b.basis && a.amount < b.amount)
}

export function separateOption(first?: Evidence, second?: Evidence) {
  if (!first?.directFlight || !second?.directFlight) throw new Error('分开出票需要本轮两个有完整航段信息的直飞 ref')
  if (first.directFlight.arrivalCode && second.directFlight.departureCode &&
    first.directFlight.arrivalCode !== second.directFlight.departureCode) throw new Error('两段机票的中转机场代码不一致')
  const option = combineSeparateFlights(first.option, second.option)
  return {
    ...option,
    flightSegments: [{ ...first.directFlight, quote: first.option.quote }, { ...second.directFlight, quote: second.option.quote }],
  }
}

function directFlights(group: EvidenceGroup, airline: unknown) {
  const flights = new Map<string, Evidence>()
  for (const row of group.entries) {
    const key = itinerary(row.option)
    if (!key || !row.directFlight) continue
    if (typeof airline === 'string' && carrier(row.directFlight.flightNumber) !== airline.toUpperCase()) continue
    const old = flights.get(key)
    if (!old || betterPrice(row.option, old.option)) flights.set(key, row)
  }
  return [...flights.values()]
}

export function withinWindow(option: Option, query: EvidenceGroup['query'], returning = false) {
  const { departureAt: departure, arrivalAt: arrival } = option
  const date = returning ? query.returnDate : query.startDate
  if (date && departure && departure.slice(0, 10) !== date) return false
  const start = departure ? Number(departure.slice(11, 13)) + Number(departure.slice(14, 16)) / 60 : NaN
  return (typeof query.earliestStartTime !== 'number' || start >= query.earliestStartTime)
    && (typeof query.latestStartTime !== 'number' || start < query.latestStartTime)
    && (typeof query.arriveBy !== 'string' || (!!arrival && !!departure && arrival.slice(0, 10) === departure.slice(0, 10)
      && /^\d{2}:\d{2}$/.test(arrival.slice(11, 16)) && arrival.slice(11, 16) <= query.arriveBy))
}

/** A reference selects one direction of one search. The model ranks options,
 *  the page retains all matches, including rows omitted from the model sample. */
export function matchingTransport(book: EvidenceBook, refs: Reference[], ranked: Option[], prior: Option[] = [], selectedId?: string, seatClass?: string) {
  const options: Option[] = []
  const used = new Set(ranked.map(o => o.id))
  const previous = new Map(prior.map(o => [itinerary(o), o.id]))
  const byJourney = new Map<string, number>()
  function add(candidate: Option, explicit = false) {
    const key = itinerary(candidate)
    if (!key) {
      if (explicit) options.push(candidate)
      return
    }
    const index = byJourney.get(key)
    if (index !== undefined) {
      const old = options[index]!
      const preferred = explicit && candidate.id === selectedId ? candidate : old
      options[index] = { ...(betterPrice(candidate, old) ? candidate : old), id: preferred.id,
        recommended: old.recommended || candidate.recommended, description: preferred.description }
      return
    }
    byJourney.set(key, options.length)
    if (explicit) {
      options.push(candidate)
      return
    }
    const savedId = previous.get(key)
    let id = savedId && !used.has(savedId) ? savedId : 'match-' + createHash('sha256').update(key).digest('hex').slice(0, 20)
    while (used.has(id)) id += '-'
    used.add(id)
    options.push({ ...candidate, id })
  }

  for (const item of ranked) add(item, true)
  // A seat reference is one fare on a departure. If the model only referenced
  // alternate seats, expand those classes instead of replacing them with the
  // cheapest fare on every train. A specific request also covers default seats.
  const groups = new Map<EvidenceGroup, Set<string>>()
  const pairs = new Map<string, Pair>()
  for (const [index, item] of refs.entries()) {
    if (item.ref) {
      const group = book.groupFor(item.ref)
      // A legacy result with no city pair may mix opposite directions.
      const evidence = book.get(item.ref)
      if (group && evidence?.option.transportLeg) {
        const seats = groups.get(group) ?? new Set<string>()
        seats.add(evidence.option.transportMode === 'train'
          ? seatClass || (item.ref.includes('.s') && evidence.seatClass) || '' : '')
        groups.set(group, seats)
      }
    } else if (item.separateRefs) {
      const [first, second] = item.separateRefs.map(r => book.groupFor(r))
      if (!first || !second) continue
      const key = pairKey(first, second)
      const pair: Pair = pairs.get(key) ?? { first, second, selected: [], query: {
        earliestStartTime: first.query.earliestStartTime, latestStartTime: first.query.latestStartTime, arriveBy: second.query.arriveBy,
      } }
      pair.selected.push(ranked[index]!)
      pairs.set(key, pair)
    }
  }
  for (const [group, seats] of groups) {
    for (const entry of group.entries) {
      if (seats.has('') || (entry.seatClass && seats.has(entry.seatClass))) add(entry.option)
      if (!seats.has('')) for (const seat of entry.alternateSeats ?? []) {
        if (seats.has(seat.name)) add(book.get(seat.ref)!.option)
      }
    }
    // Only join additional legs when the agent searched for a connecting
    // route on the same airline, date and city pair. Never infer a hub.
    const { airlineCode, flightMode, startDate } = group.query
    if (!startDate || typeof airlineCode !== 'string' || !['both', 'transfer'].includes(String(flightMode)) || group.field !== 'outboundFlights') continue
    const route = group.entries[0]?.option.transportLeg
    if (!route) continue
    // The default flight search may also return nonstops. directFlights below
    // checks single-leg evidence rather than trusting the requested mode.
    const legs = book.flightGroups().filter(leg => leg.field === group.field && leg.query.startDate === startDate &&
      (!leg.query.airlineCode || String(leg.query.airlineCode).toUpperCase() === airlineCode.toUpperCase()))
    for (const first of legs) {
      const from = first.entries[0]?.option.transportLeg
      if (from?.originCity !== route.originCity || from.destinationCity === route.destinationCity) continue
      for (const second of legs) {
        const to = second.entries[0]?.option.transportLeg
        if (to?.originCity !== from.destinationCity || to.destinationCity !== route.destinationCity) continue
        // Anchor a broader hub search to the through route's carrier and deadline.
        // A manually selected pair must obey the same constraints as auto-filled rows.
        const key = pairKey(first, second)
        const selected = pairs.get(key)?.selected ?? []
        if (selected.some(o => o.flightSegments?.some(leg => carrier(leg.flightNumber) !== airlineCode.toUpperCase())
          || !withinWindow(o, group.query))) {
          throw new InvalidConnection('请核对分开出票的航司、出发时间和最终到达时限')
        }
        pairs.set(key, { first, second, selected, query: group.query })
      }
    }
  }
  for (const { first, second, query } of pairs.values()) {
    const onward = directFlights(second, query.airlineCode)
    for (const a of directFlights(first, query.airlineCode)) for (const b of onward) {
      let match
      try { match = separateOption(a, b) } catch { continue }
      if (withinWindow(match, query)) add(match)
    }
  }
  return options
}
