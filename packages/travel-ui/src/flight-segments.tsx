import type { FlightSegment } from "@travel/domain"
import { departure, money, quoteBasis, quoteStatus } from "./format.js"

// Some suppliers only provide the short airport name. Match whole aliases,
// never a fragment of a place name or the user's origin / destination.
const mainland = [
  ["PEK", "北京", "首都"], ["PKX", "北京", "大兴"], ["SJW", "石家庄", "正定"],
  ["YCU", "运城", "盐湖"], ["WUH", "武汉", "天河"], ["PVG", "上海", "浦东"],
  ["SHA", "上海", "虹桥"], ["TFU", "成都", "天府"], ["CTU", "成都", "双流"],
  ["SZX", "深圳", "宝安"], ["CKG", "重庆", "江北"], ["CAN", "广州", "白云"],
  ["HGH", "杭州", "萧山"], ["CGQ", "长春", "龙嘉"],
] as const

function station(name: string, code?: string) {
  const key = name.trim().toUpperCase().replace(/(?:国际)?机场$/, "")
  const iata = code?.trim().toUpperCase() || (/^[A-Z]{3}$/.test(key) ? key : undefined)
  const match = mainland.find(([id, city, short]) => iata ? iata === id : key === short || key === city + short)
  return match
    ? { id: match[0], city: match[1], short: match[2], label: match[1] + match[2] }
    : { id: iata, label: name.trim(), short: name.trim(), city: undefined }
}

const offset = /(?:Z|[+-]\d\d:\d\d)$/i

function connection(prior: FlightSegment, next: FlightSegment, detail = false) {
  const from = station(prior.destination, prior.arrivalCode)
  const to = station(next.origin, next.departureCode)
  const same = from.id && to.id ? from.id === to.id
    : from.label === to.label && !/未知|待定|待核|^[-—?\s]*$/.test(from.label)
  const number = (leg: FlightSegment) => leg.flightNumber.replace(/\s/g, "").toUpperCase()
  const stop = same && number(prior) === number(next)
  const place = same ? from.label + (stop ? "经停" : "中转")
    : from.label + " → " + (from.city && from.city === to.city ? to.short : to.label) +
      (from.id && to.id ? "（换机场）" : "（机场待核实）")
  const arrival = prior.arrivalAt
  const departure = next.departureAt
  // A provider timestamp without an offset is local to that airport. Only
  // compare two naive clocks at the same airport or in a known common zone.
  const wallClock = same && !offset.test(arrival) && !offset.test(departure)
  function timestamp(at: string, known: boolean) {
    if (offset.test(at)) return Date.parse(at)
    if (wallClock) return Date.parse(at + "Z")
    return known ? Date.parse(at + "+08:00") : NaN
  }
  const minutes = Math.floor((timestamp(departure, !!to.city) - timestamp(arrival, !!from.city)) / 60_000)
  if (!(minutes > 0)) return place + " · 时长待核实"
  const hours = detail && minutes >= 60
    ? "（" + Math.floor(minutes / 60) + " 小时" + (minutes % 60 ? " " + minutes % 60 + " 分" : "") + "）" : ""
  const action = stop ? "停留 " : same ? "等待 " : "间隔 "
  return place + " · " + (detail ? action : "") + minutes + " 分钟" + hours
}

export function transferLabel(segments: FlightSegment[]) {
  return segments.slice(1).map((next, index) => connection(segments[index]!, next)).join("、")
}

function airport(name: string, code?: string, terminal?: string) {
  const building = terminal && /^\d+$/.test(terminal) ? "T" + terminal : terminal
  const { city, short } = station(name, code)
  const full = city && name.startsWith(short) ? city + name : name
  return [full, code && !name.includes(code) && code, building && !name.includes(building) && building]
    .filter(Boolean).join(" ")
}

function Endpoint({ at, station, action }: { at: string; station: string; action: string }) {
  const local = departure(at)
  const zone = at.match(offset)?.[0]
  return (
    <span className="tj-segment-end">
      <time dateTime={at}>{action} {local?.date} <b>{local?.time}</b>{zone && (" UTC" + (zone === "Z" ? "" : zone))}</time>
      <span>{station}</span>
    </span>
  )
}

export function FlightSegments({ segments, separate }: { segments: FlightSegment[]; separate?: boolean }) {
  return (
    <ol className="tj-segments" aria-label="各航段当地时间">
      {segments.map((leg, index) => {
        const quote = separate && leg.quote
        const next = segments[index + 1]
        return (
          <li key={index}>
            <div>
              <strong>{leg.flightNumber}</strong>
              {quote && <span>
                {quote.amount == null ? "暂无报价" :
                  [money(quote.amount, quote.currency), quoteBasis(quote), quoteStatus[quote.status]].join(" · ")}
                {" · "}{quote.source}
                {quote.status !== "quoted" && quote.note && " · " + quote.note}
              </span>}
            </div>
            <Endpoint action="起飞" at={leg.departureAt}
              station={airport(leg.origin, leg.departureCode, leg.departureTerminal)} />
            <Endpoint action="到达" at={leg.arrivalAt}
              station={airport(leg.destination, leg.arrivalCode, leg.arrivalTerminal)} />
            {next && <div><strong>{connection(leg, next, true)}</strong></div>}
          </li>
        )
      })}
    </ol>
  )
}
