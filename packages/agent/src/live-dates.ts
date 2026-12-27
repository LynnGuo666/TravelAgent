import { z } from 'zod'
import { modelTime } from './evidence.js'

const isoDay = z.iso.date()

export function dateContext(now: string) {
  const clock = modelTime(now)
  if (!clock) return '当前时间 ' + now
  const today = clock.slice(0, 10)
  const year = Number(today.slice(0, 4))
  const weekday = '日一二三四五六'[new Date(today).getUTCDay()]
  return '当前北京时间 ' + clock + '，今天是 ' + today + '（周' + weekday + '），明年是 ' + (year + 1) + ' 年。' +
    '中国境内默认按北京时间，境外按当地日期。未来出行只说月日且没有其他年份线索时，取从今天起最近的一次，今年已过则跨年，返程也要核对年份。' +
    '用户明确指定的日期和历史回顾不能擅自改年，过去的价格不能用实时报价代替。'
}

// Only live inventory calls use this check. A trip can begin in a timezone
// where it is still yesterday, so reject dates only once they are past UTC−12.
export function expiredDate(name: string, args: Record<string, unknown>, now: string) {
  const time = Date.parse(now)
  if (!Number.isFinite(time)) return
  const earliest = new Date(time - 12 * 3600_000).toISOString().slice(0, 10)
  const past = (day: unknown): day is string => typeof day === 'string' && day < earliest &&
    isoDay.safeParse(day).success
  if (name === 'travel_search_transport') return [args.startDate, args.returnDate].find(past)
  if (name === 'travel_search_stays' && past(args.checkInDate)) return args.checkInDate
  if (name === 'travel_search_attractions' && Array.isArray(args.places)) {
    for (const place of args.places) if (past(place?.visitDate)) return place.visitDate as string
  }
}

export function dateCorrection(day: string, now: string) {
  const clock = modelTime(now)!
  const today = clock.slice(0, 10)
  const year = Number(today.slice(0, 4)) + Number(day.slice(5) < today.slice(5))
  const next = year + day.slice(4)
  const suggestion = isoDay.safeParse(next).success ? '，可核对 ' + next : ''
  return '现在是北京时间 ' + clock + '。' + day + ' 已过期，未请求供应商。若用户未指定年份且要未来出行' +
    suggestion + '，修正年份后重新查询。明确日期不可擅改，有歧义请追问。不要把日期错误当成无结果。'
}
