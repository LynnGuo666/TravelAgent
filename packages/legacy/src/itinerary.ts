import type { Block, Point } from '@travel/domain'

import { addDays, dayOf, positive, row, rows, strings, text, type Row, type Warnings } from './values.js'

function coordinate(item: Row, warnings: Warnings): Point | undefined {
  const { lat, lng } = item
  const name = text(item.name)
  if (!name || (lat == null && lng == null)) return
  if (typeof lat !== 'number' || typeof lng !== 'number' ||
      !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
    warnings.add('已跳过无效地图坐标')
    return
  }
  const crs = item.coordinateSystem
  const known = crs === 'GCJ-02' || crs === 'WGS-84'
  if (!known) warnings.add('部分地点未记录坐标系，位置可能有偏移')
  return {
    name, lat, lng,
    coordinateSystem: known ? crs : undefined,
    note: text(item.address) || undefined,
  }
}

function fallbackDays(trip: Row): Row[] {
  const groups = new Map<number, Row[]>()
  for (const place of rows(trip.placesInput ?? row(trip.intent).places)) {
    const day = positive(place.day, 365) ?? 1
    const stops = groups.get(day) ?? []
    stops.push(place)
    groups.set(day, stops)
  }
  return [...groups].sort(([a], [b]) => a - b).map(([day, stops]) => ({ day, stops }))
}

function scheduleNote(stop: Row): string {
  const travel = row(stop.travel)
  const leave = text(stop.leave) || text(stop.end)
  const price = stop.ticket_price ?? stop.ticketPrice
  return [
    text(stop.note), text(stop.address),
    stop.must === true && '必去',
    leave && leave + ' 离开',
    stop.time_source === 'estimated' && '时间为估算',
    [text(travel.label), text(travel.duration_text), text(travel.source_label)].filter(Boolean).join(' '),
    typeof price === 'number' && price >= 0 && '旧记录门票 ¥' + price + '，价格待核',
    ...strings(stop.warnings),
  ].filter(Boolean).join(' · ')
}

export function itineraryBlocks(trip: Row, startDate: string | undefined, warnings: Warnings): Block[] {
  const detail = rows(trip.daysDetail)
  const intentNames = rows(row(trip.intent).places).map(place => text(place.name)).filter(Boolean)
  const priorNames = rows(trip.placesInput).map(place => text(place.name))
  if (detail.length && priorNames.length && intentNames.some(name => !priorNames.includes(name))) {
    // travel-ui used placesInput before intent.places. The stored file does not
    // tell us which changed last, so keep the displayed schedule and flag it.
    warnings.add('旧页面与行程请求中的地点不一致，已保留原页面日程，请重新核对')
  }
  const days = detail.length ? detail : fallbackDays(trip)
  const blocks: Block[] = []
  const points: Point[] = []
  for (const [index, day] of days.entries()) {
    const number = positive(day.day, 365) ?? index + 1
    const id = 'legacy-day-' + (index + 1)
    const title = text(day.title) || '第 ' + number + ' 天'
    const date = dayOf(day.date) || addDays(startDate, number - 1)
    if (startDate && date !== addDays(startDate, number - 1)) {
      warnings.add('旧日程日期与出发日期不一致，请核对')
    }
    const items = rows(day.stops).flatMap(stop => {
      const name = text(stop.name)
      if (!name) {
        warnings.add('已跳过无名称的行程地点')
        return []
      }
      const point = coordinate(stop, warnings)
      if (point) points.push(point)
      return [{
        title: name,
        time: text(stop.arrive) || text(stop.at) || undefined,
        note: scheduleNote(stop) || undefined, point,
      }]
    })
    if (items.length) blocks.push({ type: 'timeline', id, title, date, items })
    else blocks.push({ type: 'text', id, title, text: [date, '旧行程未记录具体安排'].filter(Boolean).join(' · ') })
  }
  if (!points.length) {
    for (const item of rows(row(trip.map).points)) {
      const point = coordinate(item, warnings)
      if (point) points.push(point)
    }
  }
  if (points.length) blocks.push({ type: 'map', id: 'legacy-map', title: '行程地点', points })
  return blocks
}
