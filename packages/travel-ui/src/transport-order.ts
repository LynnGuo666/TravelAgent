import type { Option } from "@travel/domain"

export type TransportOrder = "recommended" | "price" | "departure" | "arrival" | "duration" | "train" | "flight"

// Compare the dates and clocks shown at the station, including next-day arrivals.
function localTime(value?: string) {
  const match = value?.match(/^(\d{4}-\d\d-\d\d)[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/)
  if (!match) return
  const stamp = match[1] + "T" + match[2]
  const time = Date.parse(stamp + "Z")
  if (Number.isFinite(time) && new Date(time).toISOString().startsWith(stamp)) return time
}

function confirmedFare({ quote, departureAt }: Option) {
  if (quote?.status !== "quoted" || quote.amount == null || quote.currency === "XXX" || !quote.date) return
  if (departureAt && !departureAt.startsWith(quote.date)) return
  if (quote.visitDate && quote.visitDate !== quote.date) return
  if (quote.basis === "night" || quote.basis === "stay") return
  return quote
}

/** Sort a view of the options. Never mutate the page, infer a mode from a service code or hide a selection. */
export function orderTransport(options: Option[], requested: TransportOrder) {
  const units = new Set<string>()
  const ranked = options.map(option => {
    const fare = confirmedFare(option)
    if (fare) units.add(fare.currency + "/" + fare.basis)
    return {
      option,
      recommended: option.recommended ? 0 : 1,
      price: fare?.amount,
      departure: localTime(option.departureAt),
      arrival: localTime(option.arrivalAt),
      duration: option.durationMinutes,
      train: option.transportMode && Number(option.transportMode !== "train"),
      flight: option.transportMode && Number(option.transportMode !== "flight"),
    }
  })
  const available: TransportOrder[] = ["recommended"]
  for (const key of ["price", "departure", "arrival", "duration", "train", "flight"] as const) {
    if (key === "price" && units.size !== 1) continue
    const values = new Set(ranked.map(row => row[key]).filter(value => value != null))
    if (values.size > 1) available.push(key)
  }
  // An updated page can lose a sort key, for example when a new currency appears.
  const current = available.includes(requested) ? requested : "recommended"
  ranked.sort((a, b) => {
    const left = a[current], right = b[current]
    if (left === right) return 0
    if (left == null) return 1
    return right == null ? -1 : left - right
  })
  return { available, current, options: ranked.map(row => row.option) }
}
