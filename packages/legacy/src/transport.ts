import { FlightSegmentSchema, type FlightSegment, type Option } from '@travel/domain'
import { isRow, positive, row, strings, text, type Row } from './values.js'

// Early snapshots may only say how many stops there were. Never infer a
// missing airport or divide the total duration among the flights.
function flightSegments(item: Row): FlightSegment[] | undefined {
  const stops = item.stopovers
  if (!Array.isArray(stops) || !stops.length || stops.length > 7 || !stops.every(isRow)) return
  const numbers = text(item.title).split(/\s*[·→]\s*/)
  if (numbers.length !== stops.length + 1 || numbers.some(n => !/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/i.test(n))) return
  const segments: FlightSegment[] = []
  for (const [i, flightNumber] of numbers.entries()) {
    const previous = stops[i - 1]
    const next = stops[i]
    const segment = FlightSegmentSchema.safeParse({
      flightNumber,
      origin: text(previous ? previous.airport : item.origin),
      destination: text(next ? next.airport : item.destination),
      departureAt: text(previous ? previous.depart_at : item.dep_at).replace(' ', 'T'),
      arrivalAt: text(next ? next.arrive_at : item.arr_at).replace(' ', 'T'),
    })
    if (!segment.success) return
    segments.push(segment.data)
  }
  return segments
}

function waitLabel(value: unknown) {
  const raw = text(value).replace(/\s/g, '')
  const clock = /^(\d+):([0-5]\d)$/.exec(raw)
  const duration = /^(?:(\d+)小?时)?(?:(\d+)分(?:钟)?)?$/.exec(raw)
  const parts = clock ?? duration
  if (!raw || !parts) return ''
  const minutes = Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0)
  return Number.isSafeInteger(minutes) ? minutes + '分钟' : ''
}

function railTags(item: Row, tags: string[]) {
  const transfer = row(item.transfer)
  const station = text(transfer.station)
  const wait = waitLabel(transfer.waitTime)
  if (!station && !wait) return tags
  const trains = text(item.title).split(/\s*→\s*/)
  const same = trains.length === 2 && trains[0] === trains[1] && transfer.sameStation !== false
  const label = [same ? '同车分段' : '', station + (same ? '停留' : '换乘'), wait].filter(Boolean).join(' ')
  if (label.length > 300) return tags
  return [label, ...tags.filter(t => t !== station + '换乘' && !/^经停\s*1\s*站$/.test(t))].slice(0, 20)
}

export function transportInfo(item: Row): Pick<Option, 'transportMode' | 'durationMinutes' | 'flightSegments' | 'tags'> {
  const mode = item.mode
  const tags = strings(item.tags)
  const segments = mode === 'flight' ? flightSegments(item) : undefined
  return {
    transportMode: mode === 'flight' || mode === 'train' ? mode : undefined,
    durationMinutes: positive(item.duration_min, Number.MAX_SAFE_INTEGER),
    flightSegments: segments,
    tags: mode === 'train' ? railTags(item, tags)
      : segments ? tags.filter(tag => !/^经停\s*\d+\s*次$/.test(tag)) : tags,
  }
}
