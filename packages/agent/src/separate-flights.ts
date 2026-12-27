import { OptionSchema, type Option, type Quote } from '@travel/domain'

function direct(option: Option) {
  const { title, origin, destination, departureAt, arrivalAt, transportLeg, quote } = option
  if (option.transportMode !== 'flight' || option.separateTickets || option.flightSegments ||
    option.tags?.some(t => /经停|换乘|中转/.test(t)) || !/^(?=[A-Z0-9]?[A-Z])[A-Z0-9]{2} *\d{1,4}[A-Z]?$/i.test(title)) {
    throw new Error('分开出票只能组合两条单独查询的直飞航班')
  }
  if (!transportLeg || !origin || !destination || !departureAt || !arrivalAt || !quote) {
    throw new Error('航段缺少城市、机场、起降时刻或报价依据，请重新查询')
  }
  return { ...transportLeg, segment: { flightNumber: title, origin, destination, departureAt, arrivalAt, quote } }
}

function airport(name: string, city: string) {
  const key = name.trim().toUpperCase().replace(/(?:国际)?机场$/, '')
  if (!/^(?:\p{Script=Han}{2,}|[A-Z]{3})$/u.test(key) || /未知|待定|待核实/.test(key) ||
    key.replace(/市$/, '') === city.replace(/市$/, '')) {
    throw new Error('无法核实具体机场，请使用含机场名称或代码的直飞航段')
  }
  return key
}

function combinedQuote(a: Quote, b: Quote, date: string): Quote {
  const currency = a.currency === b.currency ? a.currency : 'XXX'
  let amount = null
  if (currency !== 'XXX' && a.amount != null && b.amount != null &&
    [a, b].every(q => q.date === date && q.basis === 'person' && q.status === 'quoted')) {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
    const unit = 10 ** (digits ?? 2)
    amount = (Math.round(a.amount * unit) + Math.round(b.amount * unit)) / unit
  }
  return {
    source: [...new Set([a.source, b.source])].join(' + '),
    observedAt: Date.parse(a.observedAt) <= Date.parse(b.observedAt) ? a.observedAt : b.observedAt,
    date, basis: 'person', currency, amount, status: amount == null ? 'unverified' : 'quoted',
    note: '分开出票，无联程保障，需自行确认行李与重新值机。',
  }
}

export function combineSeparateFlights(first: Option, second: Option): Option {
  const { originCity, destinationCity: via, segment: a } = direct(first)
  const { originCity: next, destinationCity, segment: b } = direct(second)
  if (via !== next || new Set([originCity, via, destinationCity]).size !== 3) {
    throw new Error('两段的中转城市必须一致，始发、中转和终点应为三个不同城市')
  }
  const hub = airport(a.destination, via)
  if (hub !== airport(b.origin, via) || new Set([airport(a.origin, originCity), hub, airport(b.destination, destinationCity)]).size !== 3) {
    throw new Error('无法核实为同一中转机场，请核对到达机场和下一段的出发机场')
  }

  // OTA returns local clocks. Only compare a same-day domestic connection and
  // never infer the total flying time from clocks at different airports.
  const date = a.departureAt.slice(0, 10)
  const times = [a.departureAt, a.arrivalAt, b.departureAt, b.arrivalAt]
  const [start, arrival, departure, end] = times.map(t => Date.parse(t.endsWith('+08:00') ? t : t + '+08:00'))
  if (times.some(t => !t.startsWith(date + 'T')) || !(start < arrival && departure < end)) {
    throw new Error('分开出票仅支持同日、起降顺序正确的国内航段，请核对当地时刻')
  }
  const wait = (departure - arrival) / 60_000
  if (wait < 120) {
    throw new Error('分开出票从前段落地到后段起飞至少预留两小时，仍需核实衔接')
  }
  const option = OptionSchema.safeParse({
    id: 'candidate', title: a.flightNumber + ' · ' + b.flightNumber,
    transportMode: 'flight', transportLeg: { originCity, destinationCity },
    origin: a.origin, destination: b.destination, departureAt: a.departureAt, arrivalAt: b.arrivalAt,
    durationMinutes: first.durationMinutes && second.durationMinutes
      ? first.durationMinutes + Math.round(wait) + second.durationMinutes : undefined,
    flightSegments: [a, b], separateTickets: true, quote: combinedQuote(a.quote, b.quote, date),
  })
  if (!option.success) throw new Error('两段航班的时刻、站点或报价格式无效，请改选航班')
  return option.data
}
