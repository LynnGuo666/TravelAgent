import type { FlightSegment } from "@travel/domain"
import { departure, money, quoteBasis, quoteStatus } from "./format.js"

export function transferLabel(segments: FlightSegment[]) {
  const stops = segments.slice(1).map((next, index) => {
    const prior = segments[index]!
    if (prior.arrivalCode && next.departureCode && prior.arrivalCode.toUpperCase() !== next.departureCode.toUpperCase()) {
      return prior.destination + " → " + next.origin + "（换机场）"
    }
    return prior.destination
  })
  return "经" + stops.join("、")
}

function airport(name: string, code?: string, terminal?: string) {
  const building = terminal && /^\d+$/.test(terminal) ? "T" + terminal : terminal
  return [name, code && !name.includes(code) && code, building && !name.includes(building) && building]
    .filter(Boolean).join(" ")
}

function Endpoint({ at, station, action }: { at: string; station: string; action: string }) {
  const local = departure(at)
  return (
    <span className="tj-segment-end">
      <time dateTime={at}>{action} {local?.date} <b>{local?.time}</b></time>
      <span>{station}</span>
    </span>
  )
}

export function FlightSegments({ segments, separate }: { segments: FlightSegment[]; separate?: boolean }) {
  return (
    <ol className="tj-segments" aria-label="各航段当地时间">
      {segments.map((leg, index) => {
        const quote = separate && leg.quote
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
          </li>
        )
      })}
    </ol>
  )
}
