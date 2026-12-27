import type { Quote } from "@travel/domain"

const integerPrice = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 })
const fractionalPrice = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 6 })

export function money(amount: number, currency: string) {
  // ¥ alone is ambiguous for JPY. Keep the unit explicit for all foreign currencies.
  const unit = currency === "CNY" ? "¥" : currency + " "
  const formatter = Number.isInteger(amount) ? integerPrice : fractionalPrice
  return unit + formatter.format(amount)
}

export const basisText: Record<Quote["basis"], string> = {
  person: "人", night: "晚", stay: "整段住宿", ticket: "张", group: "组",
}

export const quoteStatus: Record<Quote["status"], string> = {
  quoted: "查询价", estimate: "估算", starting: "区间起价", unverified: "待核实",
}

export function quoteBasis(quote: Quote) {
  return quote.basis === "stay" && quote.nights != null
    ? quote.nights + " 晚合计"
    : quote.basis === "stay" ? "住宿合计" : "每" + basisText[quote.basis]
}

export function safeUrl(value?: string) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === "https:" && !url.username && !url.password) return url.toString()
  } catch {
    // Invalid supplier links are not actionable.
  }
}

const observedFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
})

/** Preserve local station / airport dates. Only the query observation is an instant. */
export function observedTime(value: string) {
  if (!value.trim()) return
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return observedFormatter.format(timestamp) + " 北京时间"
  return value.replace("T", " ")
}

export function departure(value?: string) {
  if (!value) return
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d\d:\d\d)/)
  if (!match) return { time: value }
  return { date: match[1], time: match[2] }
}

export function dateLabel(iso: string) {
  const date = new Date(iso + "T00:00:00Z")
  if (!Number.isFinite(date.getTime())) return iso
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "UTC", month: "long", day: "numeric", weekday: "short",
  }).format(date)
}

/** Omit a second label only when the title contains this exact calendar day. */
export function hasDayLabel(title: string, iso: string) {
  const compact = title.replace(/\s+/g, "")
  if (compact.includes(iso)) return true
  const [year, month, day] = iso.split("-").map(Number)
  const matches = [...compact.matchAll(/(?<!\d)(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/g)]
  const [only] = matches
  return !!only && matches.length === 1 && (!only[1] || Number(only[1]) === year) &&
    Number(only[2]) === month && Number(only[3]) === day
}
