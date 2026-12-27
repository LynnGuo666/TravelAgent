import { Button, Popover, PopoverContent, PopoverTrigger } from "@heroui/react"
import type { Option } from "@travel/domain"
import { Clock3, X } from "lucide-react"
import { useState } from "react"

type Window = readonly [string, string]
export type TimeFilter = { departure: Window; arrival: Window }
export const allTimes: TimeFilter = { departure: ["", ""], arrival: ["", ""] }

const presets = [
  ["不限", "", ""], ["凌晨", "00:00", "05:59"], ["上午", "06:00", "11:59"],
  ["下午", "12:00", "17:59"], ["晚上", "18:00", "23:59"],
] as const

/** Compare wall-clock minutes at each endpoint. Never convert a station's clock to the browser's time zone. */
function inWindow(value: string | undefined, [from, until]: Window) {
  if (!from && !until) return true
  const clock = value?.match(/^(?:\d{4}-\d\d-\d\d[T ])?((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/)?.[1]
  if (!clock) return false
  if (from && until && from > until) return clock >= from || clock <= until
  return (!from || clock >= from) && (!until || clock <= until)
}

export function matchesTime(option: Option, filter: TimeFilter) {
  return inWindow(option.departureAt, filter.departure) && inWindow(option.arrivalAt, filter.arrival)
}

function rangeLabel([start, end]: Window) {
  if (!start && !end) return ""
  return (start || "00:00") + "–" + (start && end && start > end ? "次日 " : "") + (end || "23:59")
}

export function filterLabel(value: TimeFilter) {
  const from = rangeLabel(value.departure)
  const to = rangeLabel(value.arrival)
  return [from && "出发 " + from, to && "到达 " + to].filter(Boolean).join("　")
}

function TimeRange({ label, range: [from, until], change }: {
  label: string; range: Window; change: (range: Window) => void
}) {
  return (
    <fieldset>
      <legend>{label}时间</legend>
      <div className="tj-presets">
        {presets.map(([text, start, end]) =>
          <button type="button" key={text} onClick={() => change([start, end])}
            aria-pressed={start === from && end === until} aria-label={label + text}>
            {text}
          </button>
        )}
      </div>
      <div className="tj-clocks">
        <input type="time" aria-label={"最早" + label} step={60} value={from}
          onChange={event => change([event.currentTarget.value, until])} />
        <span>{from && until && from > until ? "至次日" : "至"}</span>
        <input type="time" aria-label={"最晚" + label} step={60} value={until}
          onChange={event => change([from, event.currentTarget.value])} />
      </div>
    </fieldset>
  )
}

type Props = { value: TimeFilter; onChange: (next: TimeFilter) => void; count: number }

export function TimeMenu({ title, value, onChange, count, departures, arrivals }: Props & {
  title: string; departures: boolean; arrivals: boolean
}) {
  const [open, setOpen] = useState(false)
  const active = !!filterLabel(value)
  return (
    <Popover placement="bottom-end" offset={5} isOpen={open} onOpenChange={setOpen}
      classNames={{ content: "tj-time-pop" }}>
      <PopoverTrigger>
        <Button type="button" variant="flat" size="sm" radius="full" className="tj-order-button"
          data-active={active || undefined} aria-label={title + "时间筛选"}>
          <Clock3 size={16} aria-hidden /> 时间
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={title + "时间范围"}>
        <div className="tj-time-fields">
          {departures && <TimeRange label="出发" range={value.departure}
            change={departure => onChange({ ...value, departure })} />}
          {arrivals && <TimeRange label="到达" range={value.arrival}
            change={arrival => onChange({ ...value, arrival })} />}
          <div className="tj-time-foot">
            <Button size="sm" variant="light" isDisabled={!active} onPress={() => onChange(allTimes)}>重置</Button>
            <span aria-live="polite">{count} 项符合</span>
            <Button size="sm" color="primary" onPress={() => setOpen(false)}>完成</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function ActiveTimes({ value, onChange, count, selection }: Props & { selection?: string }) {
  return (
    <div className="tj-active-time">
      <button type="button" onClick={() => onChange(allTimes)} aria-label="清除时间筛选">
        {filterLabel(value)} <X size={14} aria-hidden />
      </button>
      <span role="status">{count ? count + " 项符合" : "没有符合时段的班次"}
        {selection && " · 已选 " + selection + " 不在此时段"}</span>
    </div>
  )
}
