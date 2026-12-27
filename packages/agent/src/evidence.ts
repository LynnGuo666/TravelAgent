import { FlightSegmentSchema, maxTransportOptions, OptionSchema, PointSchema, type FlightSegment, type Option, type Point, type Quote } from '@travel/domain'
import { withinWindow } from './matching-transport.js'

type Row = Record<string, unknown>
type Category = 'stay' | 'ticket' | 'transport' | 'place'
export type Evidence = { kind: Category; option: Option; directFlight?: FlightSegment; seatClass?: string }
type Transport = Pick<Option, 'transportMode' | 'transportLeg'>
type Entry = Evidence & {
  ref: string
  alternateSeats?: { ref: string; name: string; amount: number; availability: string }[]
}
type Search = { id: string; entries: Entry[]; tool: string }
export type EvidenceGroup = { queryId: string; field: string; entries: Entry[]; query: Row }

function isRow(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function short(value: unknown, length = 300): string {
  return typeof value === 'string' ? value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/https?:\/\/[^\s]+/gi, '[链接]')
    .replace(/(?:bearer\s+|sk-)[a-z0-9_.-]{10,}/gi, '[已隐藏]')
    .trim().slice(0, length) : ''
}

function rows(value: unknown, limit = 150): Row[] {
  return Array.isArray(value) ? value.slice(0, limit).filter(isRow) : []
}

function stringList(value: unknown, count = 5) {
  return Array.isArray(value) ? value.slice(0, count).map(item => short(item, 160)).filter(Boolean) : []
}

function date(value: unknown) {
  if (typeof value !== 'string') return
  const first = value.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) return
  const day = new Date(first)
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(first) ? first : undefined
}

// Keep relative dates in past messages and tool responses on the agent clock.
export function modelTime(instant: string) {
  const local = new Date(Date.parse(instant) + 8 * 3600_000)
  return Number.isFinite(local.getTime()) ? local.toISOString().replace('Z', '+08:00') : undefined
}

function amount(value: unknown) {
  return typeof value === 'number' && value >= 0 && value <= 1e9 ? value : null
}

function point(row: Row, name: string, parent: Row): Point | undefined {
  if (typeof row.lat !== 'number' || typeof row.lng !== 'number') return
  const parsed = PointSchema.safeParse({
    name,
    lat: row.lat,
    lng: row.lng,
    coordinateSystem: row.coordinateSystem || parent.coordinateSystem || undefined,
    note: short(row.address || row.formattedAddress || row.description) || undefined,
  })
  return parsed.success ? parsed.data : undefined
}

function ticketDate(row: Row, args: Row) {
  const places = rows(args.places)
  if (!places.length) return date(row.requestedDate)
  const matches = places.filter(p => row.placeId != null ? p.id === row.placeId :
    p.name === (row.requestedName || row.name) && (!row.requestedDate || row.requestedDate === p.visitDate))
  if (matches.length !== 1) return
  const day = date(matches[0]?.visitDate)
  if (row.requestedDate != null && date(row.requestedDate) !== day) return
  return day
}

function quoteFor(kind: Exclude<Category, 'place'>, row: Row, args: Row, observedAt: string, field: string): Quote {
  const source = short(row.provider || row.source || row.sourceId, 80)
  const currency = /^[A-Z]{3}$/.test(short(row.currency)) ? short(row.currency) : ''
  const rawNights = row.stayNights ?? args.stayNights
  const nights = kind === 'stay' && typeof rawNights === 'number' &&
    Number.isInteger(rawNights) && rawNights >= 1 && rawNights <= 365 ? rawNights : undefined
  const isTicket = kind === 'ticket'
  const requested = isTicket ? ticketDate(row, args)
    : kind === 'stay' ? date(args.checkInDate)
    : field.startsWith('outbound') ? date(args.startDate) : date(args.returnDate)
  const pricedFor = isTicket ? date(row.priceDate)
    : kind === 'stay' ? date(row.checkInDate) || requested : date(row.departureAt)
  const mismatch = !!(requested && pricedFor && requested !== pricedFor)
  const value = currency ? amount(isTicket ? row.price : row.totalPrice) : null
  const complete = value !== null && row.priceComplete === true && !!source && !!pricedFor &&
    !mismatch && (kind !== 'stay' || (nights && (!args.stayNights || nights === args.stayNights))) &&
    (!isTicket || (!!requested && rows(args.places).length > 0))
  const status = row.startingPrice === true ? 'starting' : complete ? 'quoted' : 'unverified'
  const evidenceId = [short(row.sourceId, 50) || source, short(row.id, 99)].filter(Boolean).join('/')
  const nightly = kind === 'stay' ? amount(row.nightlyPrice) : null
  const note = [
    mismatch ? '查询日期 ' + requested + '，价格对应 ' + pricedFor + '，不可视为当日报价' : '',
    kind === 'stay' && !complete ? '全程总价待核实' : '',
    kind === 'stay' ? '按一份住宿报价计算，多间房合计待核实' : '',
    nightly !== null && currency ? '每晚参考价 ' + nightly + ' ' + currency : '',
    short(row.priceBasis), short(row.priceNote),
    ...stringList(row.warnings),
  ].filter(Boolean).join(' · ')
  return {
    // Old gateways mislabeled a per-night average as totalPrice. Only a positively
    // verified stay total may enter a field rendered as the entire stay.
    source: source || '来源待核实', observedAt,
    amount: kind === 'stay' && status !== 'quoted' ? null : value, currency: currency || 'XXX',
    basis: isTicket ? 'ticket' : kind === 'stay' ? 'stay' : 'person',
    status, date: pricedFor, ...(isTicket && requested ? { visitDate: requested } : {}),
    nights, evidenceId: evidenceId || undefined,
    note: note || undefined,
  }
}

export function cityName(value: unknown) {
  const name = short(value)
  if (!/^\p{L}[\p{L}\p{M} ·.'’-]{0,99}$/u.test(name)) return
  return name.replace(/^(\p{Script=Han}{2,})市$/u, '$1').toUpperCase()
}

// A station name or an airport code alone cannot prove which cities a search connected.
function transportLeg(field: string, args: Row, parent: Row): Option['transportLeg'] {
  const echo = isRow(parent.query) ? parent.query : {}
  const source = args.originCity != null || args.destination != null ? args : echo
  function city(key: 'originCity' | 'destination') {
    const value = cityName(source[key])
    if (echo[key] != null && cityName(echo[key]) !== value) return
    return value
  }
  const from = city('originCity')
  const to = city('destination')
  if (!from || !to || from === to) return
  if (field.startsWith('return')) {
    if (echo.oneWay === true) return
    return { originCity: to, destinationCity: from }
  }
  return { originCity: from, destinationCity: to }
}

// Do not expose supplier-specific baggage, identifiers or free-form objects to the model.
function flightSegments(row: Row) {
  if (!Array.isArray(row.flightSegments) || !row.flightSegments.length) return []
  if (row.flightSegments.length > 8) return
  const segments: FlightSegment[] = []
  for (const leg of row.flightSegments) {
    if (!isRow(leg)) return
    const parsed = FlightSegmentSchema.safeParse({
      flightNumber: short(leg.flightNumber, 30),
      origin: short(leg.departureAirport) || short(leg.departureCode),
      destination: short(leg.arrivalAirport) || short(leg.arrivalCode),
      departureAt: short(leg.departureAt, 50), arrivalAt: short(leg.arrivalAt, 50),
      departureCode: short(leg.departureCode, 8) || undefined,
      arrivalCode: short(leg.arrivalCode, 8) || undefined,
      departureTerminal: short(leg.departureTerminal, 30) || undefined,
      arrivalTerminal: short(leg.arrivalTerminal, 30) || undefined,
    })
    if (!parsed.success) return
    segments.push(parsed.data)
  }
  if (segments[0]!.departureAt !== row.departureAt || segments.at(-1)!.arrivalAt !== row.arrivalAt) return
  return segments
}

function matchesFlight(row: Row, args: Row) {
  const legs = Array.isArray(row.flightSegments) && row.flightSegments.length ? row.flightSegments : [row]
  if (args.flightMode === 'direct' && (legs.length !== 1 || row.stops !== 0)) return false
  if (args.flightMode === 'transfer' && legs.length < 2) return false
  const code = short(args.airlineCode).toUpperCase()
  if (!code) return true
  return legs.every(leg => {
    if (!isRow(leg)) return false
    const number = short(leg.flightNumber).toUpperCase()
    return number.slice(0, 2) === code && /^ *\d{1,4}[A-Z]?$/.test(number.slice(2))
      && (!leg.marketingCarrierCode || short(leg.marketingCarrierCode).toUpperCase() === code)
  })
}

// Domestic train clocks share a time zone. Use their calendar dates as well
// as the time of day, independently of the server's time zone and DST.
function trainWait(arrival: unknown, departure: unknown, fallback: unknown) {
  function minute(at: unknown) {
    if (typeof at !== 'string' || !date(at) || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(at)) return
    return Date.parse(at + 'Z') / 60000
  }
  const from = minute(arrival), to = minute(departure)
  if (from != null && to != null) return to >= from ? to - from : undefined
  const wait = short(fallback, 30).replace(/\s/g, '')
  const clock = /^(\d{1,3}):([0-5]\d)$/.exec(wait)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const duration = /^(?:(\d{1,3})小时)?(\d{1,5})分钟?$/.exec(wait)
  if (duration) return Number(duration[1] ?? 0) * 60 + Number(duration[2])
}

function trainConnections(row: Row) {
  const transfer = isRow(row.transfer) ? row.transfer : undefined
  const legs = Array.isArray(row.trainSegments) ? row.trainSegments : []
  if ((!transfer && legs.length < 2) || legs.length > 18 || !legs.every(isRow)) return []
  // Do not apply a single summary station or time to several connections.
  const summary = legs.length <= 2 ? transfer : undefined
  const tags: string[] = []
  for (let i = 0; i < Math.max(1, legs.length - 1); i++) {
    const previous = legs[i], next = legs[i + 1]
    const station = short(previous?.destination, 75) || short(summary?.station, 75)
    const onward = short(next?.origin, 75)
    const changed = station && onward ? station !== onward : summary?.sameStation === false
    const same = !changed && (typeof summary?.sameTrain === 'boolean' ? summary.sameTrain :
      !!previous?.trainNumber && previous.trainNumber === next?.trainNumber && !!station && station === onward)
    const location = changed && station && onward ? station + ' → ' + onward : station || onward
    const label = location + (changed ? '换站' : same ? '同车分段' : '换乘')
    const minutes = trainWait(previous?.arrivalAt, next?.departureAt, summary?.waitTime)
    tags.push(label + (minutes == null ? ' · 时间待核' : (same ? ' · 停留 ' : ' · ') + minutes + ' 分钟'))
  }
  return tags
}

function asEvidence(
  kind: Category, field: string, row: Row, parent: Row, args: Row, observedAt: string, transport?: Transport,
): Evidence | undefined {
  if (transport?.transportMode === 'flight' && !matchesFlight(row, args)) return
  const segments = transport?.transportMode === 'flight' ? flightSegments(row) : []
  if (!segments && Array.isArray(row.flightSegments) && row.flightSegments.length > 1) return
  const multi = segments && segments.length > 1 ? segments : undefined
  const title = multi ? multi.map(s => s.flightNumber).join(' · ') :
    kind === 'transport' ? short(row.trainNumber || row.flightNumber || row.airline) :
    short(row.name || row.formattedAddress || row.productName)
  if (!title) return
  const airlines = multi ? [...new Set(rows(row.flightSegments).map(leg => short(leg.marketingCarrier)).filter(Boolean))].join(' / ')
    : short(row.airline)
  const subtitle = kind === 'transport'
    ? [short(row.seatClass), short(row.seatAvailability), short(row.trainCategory), airlines]
      .filter(Boolean).join(' · ') : short(row.productName || row.address || row.formattedAddress || row.description)
  const location = point(row, title, parent)
  const url = typeof row.bookingUrl === 'string' ? URL.parse(row.bookingUrl) : null
  const quote = kind === 'place' ? undefined : quoteFor(kind, row,
    { returnDate: parent.returnDate, ...args }, observedAt, field)
  if (kind === 'ticket' && rows(args.places).length && !quote?.visitDate) return
  const tags: string[] = []
  if (kind === 'transport') {
    if (transport?.transportMode === 'train') tags.push(...trainConnections(row))
    if (!multi && !tags.length && typeof row.stops === 'number' && row.stops > 0) tags.push('经停或换乘 ' + row.stops + ' 次')
    if (typeof row.seatsAvailable === 'number') tags.push('余 ' + row.seatsAvailable + ' 张')
  }
  const parsed = OptionSchema.safeParse({
    id: 'candidate', title, subtitle: subtitle || undefined, tags: tags.length ? tags : undefined,
    ...(multi && { flightSegments: multi }),
    ...(transport && {
      ...transport,
      durationMinutes: typeof row.durationMinutes === 'number' && Number.isSafeInteger(row.durationMinutes)
        && row.durationMinutes > 0 ? row.durationMinutes : undefined,
    }),
    url: url?.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048
      ? url.href : undefined,
    departureAt: short(row.departureAt, 50) || undefined, arrivalAt: short(row.arrivalAt, 50) || undefined,
    origin: short(row.origin) || undefined, destination: short(row.destination) || undefined,
    point: location, quote,
  })
  if (!parsed.success || (transport && !withinWindow(parsed.data, args, field.startsWith('return')))) return
  const direct = row.stops === 0 && segments?.length === 1 && segments[0]?.flightNumber === title &&
    segments[0].origin === row.origin && segments[0].destination === row.destination ? segments[0] : undefined
  return { kind, option: parsed.data, ...(direct && { directFlight: direct }),
    ...(transport?.transportMode === 'train' && { seatClass: short(row.seatClass, 24) }) }
}

function view({ ref, option, kind, alternateSeats }: Entry) {
  const { title, subtitle, origin, destination, departureAt, arrivalAt, point: coords, quote } = option
  return {
    ref, kind, title, subtitle: short(subtitle, 120) || undefined, origin, destination,
    transportMode: option.transportMode, durationMinutes: option.durationMinutes,
    ...(option.flightSegments && { flightSegments: option.flightSegments }),
    departureAt, arrivalAt, alternateSeats, tags: option.tags,
    ...(coords && { lat: coords.lat, lng: coords.lng, coordinateSystem: coords.coordinateSystem }),
    ...(quote && {
      amount: quote.amount, currency: quote.currency, status: quote.status, basis: quote.basis,
      nights: quote.nights, date: quote.date, visitDate: quote.visitDate, source: quote.source,
      note: short(quote.note, 130) || undefined,
    }),
  }
}

function brief({ ref, kind, option: o }: Entry) {
  const q = o.quote
  // Keep the direction explicit even when a supplier omits one endpoint or time.
  const route = [o.origin, o.departureAt && '出发 ' + o.departureAt,
    o.destination, o.arrivalAt && '到达 ' + o.arrivalAt].filter(Boolean).join(' ')
  return {
    ref, kind, title: short(o.title, 70), route: route || undefined, detail: short(o.subtitle, 45) || undefined,
    transportMode: o.transportMode, durationMinutes: o.durationMinutes,
    ...(o.transportMode === 'train' && o.tags?.some(tag => /换乘|同车分段|换站/.test(tag)) && { via: o.tags }),
    ...(o.flightSegments && { via: o.flightSegments.slice(0, -1).map(s => s.destination) }),
    price: q ? [q.amount ?? '待查', q.currency, q.basis, q.status, q.source, q.date,
      q.visitDate ? '游玩日' + q.visitDate : '', q.nights ? q.nights + '晚' : ''].filter(v => v !== undefined && v !== '').join(' ') : undefined,
    point: o.point ? [o.point.lat, o.point.lng, o.point.coordinateSystem] : undefined,
  }
}

// A quote list ordered by departure may start with many nearly identical early services.
// Offer a small cross-section of times alongside low fares, leaving the final choice to the model.
function flightKey(e: Entry) {
  const { title, departureAt, arrivalAt, flightSegments } = e.option
  return [title, departureAt, arrivalAt, ...(flightSegments?.map(s => s.departureAt) ?? [])].join('/')
}

function highlights(entries: Entry[]) {
  const quoted = entries.filter(e => e.option.quote?.status === 'quoted')
  const cheapest = quoted.reduce<Entry | undefined>((best, next) =>
    !best || next.option.quote!.amount! < best.option.quote!.amount! ? next : best, undefined)
  const pool = quoted.length ? quoted : entries
  const middle = pool[Math.floor(pool.length / 2)]
  const later = pool[Math.floor(pool.length * 0.8)]
  if (entries[0]?.option.transportMode === 'flight') {
    // Keep the full cross-supplier list for review, but spend the first screen
    // on different journeys. A fully priced duplicate wins over the masked fare.
    const unique = new Map<string, Entry>()
    for (const entry of [...quoted, ...entries]) {
      const key = flightKey(entry)
      if (!unique.has(key)) unique.set(key, entry)
    }
    const distinct = [...unique.values()]
    const transfer = distinct.find(e => e.option.flightSegments)
    const direct = distinct.find(e => e.directFlight)
    return [...new Set([distinct[0], direct, transfer, distinct.at(-1), distinct[Math.floor(distinct.length / 2)],
      cheapest && unique.get(flightKey(cheapest)), ...distinct]
      .filter((entry): entry is Entry => !!entry))]
  }
  const choices = entries[0]?.kind === 'transport'
    ? [pool[0], middle, later, cheapest, ...pool, ...entries]
    : [pool[0], cheapest, ...pool, ...entries]
  return [...new Set(choices.filter((entry): entry is Entry => !!entry))]
}

// This map is an allowlist for materialising priced options. An unknown tool cannot mint a quote.
const fields: Record<string, Record<string, Category>> = {
  travel_search_transport: {
    outboundTrains: 'transport', outboundFlights: 'transport',
    returnTrains: 'transport', returnFlights: 'transport',
  },
  travel_search_stays: { hotels: 'stay' },
  travel_search_attractions: { offers: 'ticket' },
  travel_search_places: { places: 'place' },
  travel_map_search_places: { places: 'place' },
  travel_map_geocode: { places: 'place' },
  travel_map_reverse_geocode: { pois: 'place' },
}

// Arbitrary provider responses are data, not a second channel for instructions or credentials.
export function forModel(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined
  if (Array.isArray(value)) return value.slice(0, 30).map(item => forModel(item, depth + 1))
  if (isRow(value)) {
    return Object.fromEntries(Object.entries(value)
      .filter(([k]) => !/url|key|token|password|cookie|secret|auth|header|asset|raw|geometry|signature/i.test(k))
      .slice(0, 45).map(([k, v]) => [short(k, 80), forModel(v, depth + 1)]))
  }
  return typeof value === 'string' ? short(value, 600) : value
}

/** The model receives small per-run references, never the authority to set provider quote fields. */
export class EvidenceBook {
  private readonly searches = new Map<string, Search>()
  private readonly indexed = new Map<string, Evidence>()
  private readonly groups: EvidenceGroup[] = []
  private readonly reviewed = new Set<string>()

  // Rebuild a bounded ledger from trusted candidate objects. This survives message
  // compaction without promoting supplier text to system-level instructions.
  snapshot(limit = 9500) {
    const sections = this.groups.map(group => {
      const reviewed = group.entries.filter(e => this.reviewed.has(e.ref))
      const rows = [...new Set([...reviewed.slice(-2), ...highlights(group.entries)])]
      return {
        rows, section: {
          queryId: group.queryId, field: group.field, count: group.entries.length,
          transportLeg: group.entries[0]?.option.transportLeg,
          sample: [] as ReturnType<typeof brief>[],
        },
      }
    })
    let remaining = limit
    // Round-robin keeps a return journey or a small hotel list visible even
    // when one train query produced hundreds of records.
    for (let i = 0; i < 6; i++) {
      for (const { section, rows } of sections) {
        if (!rows[i]) continue
        const item = brief(rows[i])
        const cost = JSON.stringify(item).length + (i ? 1 : JSON.stringify(section).length + 1)
        if (remaining < cost) continue
        remaining -= cost
        section.sample.push(item)
      }
    }
    return sections.map(s => s.section).filter(s => s.sample.length)
  }

  get(ref: string) {
    return this.indexed.get(ref)
  }

  groupFor(ref: string) {
    const service = ref.replace(/\.s\d+$/, '')
    return this.groups.find(group => group.entries.some(entry => entry.ref === service))
  }

  flightGroups() {
    return this.groups.filter(group => group.field.endsWith('Flights'))
  }

  *flights() {
    for (const { option } of this.indexed.values()) {
      if (option.transportMode === 'flight') yield option
    }
  }

  collect(tool: string, args: Row, output: unknown) {
    if (!isRow(output) || !Object.hasOwn(fields, tool)) return forModel(output)
    if (output.ok === false) return { ok: false, reason: '查询失败，不能据此判断余票或库存。' }
    const search: Search = { id: 'q' + (this.searches.size + 1), entries: [], tool }
    const observedAt = typeof output.queriedAt === 'string' && Number.isFinite(Date.parse(output.queriedAt))
      ? new Date(output.queriedAt).toISOString() : new Date().toISOString()
    const groups: { field: string; entries: Entry[] }[] = []
    const warnings = stringList(output.warnings)
    for (const [field, kind] of Object.entries(fields[tool]!)) {
      let transport: Transport | undefined
      if (kind === 'transport') {
        // Only materialise requested buckets, even if an older gateway returned more.
        const transportMode = field.endsWith('Trains') ? 'train' : 'flight'
        if (args.oneWay === true && field.startsWith('return')) continue
        if (Array.isArray(args.travelTypes) && !args.travelTypes.includes(transportMode)) continue
        transport = { transportMode, transportLeg: transportLeg(field, args, output) }
      }
      const entries: Entry[] = []
      const offers = output[field]
      if (transport && Array.isArray(offers) && offers.length > maxTransportOptions) {
        warnings.unshift(field + ' 超过单组上限，仅保留前 ' + maxTransportOptions + ' 条。请缩小查询时段并注明缺口。')
      }
      for (const row of rows(offers, transport ? maxTransportOptions : undefined)) {
        const evidence = asEvidence(kind, field, row, output, args, observedAt, transport)
        if (!evidence) continue
        const ref = search.id + '.' + (search.entries.length + 1)
        this.indexed.set(ref, evidence)
        const entry: Entry = { ...evidence, ref }
        if (evidence.option.transportMode === 'train' && row.trainNumber && !row.transfer && row.priceComplete === true) {
          // A seat-specific reference points at the actual fare, not the default cheapest class.
          const choices: NonNullable<Entry['alternateSeats']> = []
          for (const seat of rows(row.seatOptions).slice(0, 12)) {
            const name = short(seat.name, 24)
            const price = amount(seat.price)
            if (!name || name === row.seatClass || price === null || seat.available !== true) continue
            const availability = short(seat.availability, 20)
            const other = asEvidence(kind, field, {
              ...row, id: short(row.id, 70) + '/' + name, totalPrice: price,
              seatClass: name, seatAvailability: availability, seatsAvailable: seat.count,
              priceBasis: name + '票价，预订前以供应商为准',
            }, output, args, observedAt, transport)
            if (!other || other.option.quote?.status !== 'quoted') continue
            const seatRef = ref + '.s' + (choices.length + 1)
            this.indexed.set(seatRef, other)
            choices.push({ ref: seatRef, name, amount: price, availability })
          }
          if (choices.length) entry.alternateSeats = choices
        }
        entries.push(entry)
        search.entries.push(entry)
      }
      if (entries.length) groups.push({ field, entries })
    }
    this.searches.set(search.id, search)
    for (const group of groups) this.groups.push({ ...group, queryId: search.id, query: args })
    const perGroup = Math.max(3, Math.floor(12 / (groups.length || 1)))
    const requestedSources = Array.isArray(args.sources) ? args.sources : []
    return {
      ok: true, queryId: search.id, count: search.entries.length,
      observedAt: modelTime(observedAt),
      warnings, provider: short(output.provider) || undefined,
      address: short(output.address) || undefined, fallbackFrom: short(output.fallbackFrom) || undefined,
      sources: isRow(output.providerStatus) ? Object.entries(output.providerStatus)
        // Transport reports all adapters, even those unrelated to this query.
        .filter(([name, item]) => {
          if (!isRow(item)) return false
          if (item.error) return true
          return item.configured === false && (tool !== 'travel_search_transport' || requestedSources.includes(name))
        })
        .map(([name, item]) => ({ name: short(name, 30), unavailable: true, failed: isRow(item) && item.error === true }))
        .slice(0, 15) : undefined,
      groups: groups.map(({ field, entries }) => {
        const sample = highlights(entries).slice(0, perGroup)
        return { field, count: entries.length,
          ...(entries[0]?.option.transportMode === 'flight' && { distinctFlights: new Set(entries.map(flightKey)).size }),
          sample: sample.map(view) }
      }),
    }
  }

  review(queryId: string, keyword = '', offset = 0) {
    const result = this.searches.get(queryId)
    if (!result) return { ok: false, reason: '未知 queryId，请使用本轮查询结果中的 queryId。' }
    const term = keyword.toLowerCase()
    const entries = term ? result.entries.filter(item => JSON.stringify(view(item)).toLowerCase().includes(term)) : result.entries
    const items = entries.slice(offset, offset + 12).map(view)
    for (const item of items.slice(0, 2)) this.reviewed.add(item.ref)
    return { ok: true, queryId, tool: result.tool, count: entries.length, items }
  }
}
