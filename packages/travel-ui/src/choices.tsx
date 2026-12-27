import { Button, Card, Chip, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger } from "@heroui/react"
import type { Block, Option, Quote } from "@travel/domain"
import { ArrowDownWideNarrow, ArrowRight, Check, ChevronDown, ExternalLink, MapPin, Plane, TrainFront } from "lucide-react"
import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { departure, hasDayLabel, money, observedTime, quoteBasis, quoteStatus, safeUrl } from "./format.js"
import { FlightSegments, transferLabel } from "./flight-segments.js"
import type { Actions } from "./page.js"
import { LocationLink } from "./location.js"
import { ChoiceConflicts, type Conflict } from "./timeline.js"
import { orderTransport, type TransportOrder } from "./transport-order.js"
import { ActiveTimes, allTimes, filterLabel, matchesTime, TimeMenu } from "./transport-time.js"

type ChoiceBlock = Extract<Block, { type: "choices" }>

function durationLabel(minutes: number) {
  if (minutes < 60) return minutes + "分钟"
  return Math.floor(minutes / 60) + "小时" + (minutes % 60 ? minutes % 60 + "分" : "")
}

function journey(option: Option) {
  const from = departure(option.departureAt)
  const to = departure(option.arrivalAt)
  return { from, to, day: from?.date === to?.date ? from?.date : undefined }
}

// A single group may compare different departure cities. Only expand Chinese
// airport names using the direction supplied by the search that found the fare.
function airportLabel(name: string, city?: string) {
  const prefix = city?.replace(/市$/, "")
  if (!prefix || !/^\p{Script=Han}{2,}$/u.test(prefix) || !/^\p{Script=Han}+$/u.test(name)
    || name.includes(prefix) || prefix.includes(name)) return name
  return prefix + name
}

function Times({ option, route }: { option: Option; route: ReturnType<typeof journey> }) {
  const { from, to, day } = route
  const leg = option.transportMode === "flight" ? option.transportLeg : undefined
  const showOrigin = from || option.origin
  const showDestination = to || option.destination
  if (!showOrigin && !showDestination) return null
  return (
    <span className="tj-journey">
      {showOrigin && (
        <span>
          {!day && from?.date && <small>{from.date}</small>}
          {from && <b>{from.time}</b>}
          {option.origin && <span>{airportLabel(option.origin, leg?.originCity)}</span>}
        </span>
      )}
      {showOrigin && showDestination && <ArrowRight size={18} aria-label="到" />}
      {showDestination && (
        <span>
          {!day && to?.date && <small>{to.date}</small>}
          {to && <b>{to.time}</b>}
          {option.destination && <span>{airportLabel(option.destination, leg?.destinationCity)}</span>}
        </span>
      )}
    </span>
  )
}

// A missing price alone is not evidence of unavailable seats. Early imports
// keep the explicit 12306 result in the note, before transportMode existed.
function noSeat(o: Option) {
  return o.transportMode !== "flight" && o.quote?.amount == null &&
    [o.subtitle, o.description, o.quote?.note].some(s => s?.split(" · ").some(
      part => /^(?:部分车程)?无可售席别$/.test(part.trim())))
}

function Amount({ quote, separate, unavailable }: { quote?: Quote; separate?: boolean; unavailable?: boolean }) {
  if (unavailable) return <span className="tj-no-price">未查到余票</span>
  if (quote?.amount == null) return <span className="tj-no-price">{separate ? "合计待核实" : quote ? "暂无报价" : "价格待查"}</span>
  const uncertain = quote.status === "unverified" || quote.status === "estimate"
  return (
    <span className="tj-price">
      <strong>{money(quote.amount, quote.currency)}{quote.status === "starting" && " 起"}</strong>
      <small>{quoteBasis(quote)}</small>
      {uncertain && <small className="tj-verify">{quoteStatus[quote.status]}</small>}
    </span>
  )
}

function QuoteDates({ quote, departureDate }: { quote: Quote; departureDate?: string }) {
  const showPriceDate = quote.date && quote.date !== departureDate && quote.date !== quote.visitDate
  if (!quote.visitDate && !showPriceDate) return null
  return (
    <span className="tj-quote-dates">
      {quote.visitDate && (
        <span>计划游玩 <time dateTime={quote.visitDate}>{quote.visitDate}</time></span>
      )}
      {showPriceDate && (
        <span>{quote.status === "starting" ? "起价对应 " : "价格日期 "}<time dateTime={quote.date}>{quote.date}</time></span>
      )}
    </span>
  )
}

function QuoteSource({ quote }: { quote: Quote }) {
  const observedAt = observedTime(quote.observedAt)
  return (
    <span className="tj-evidence">
      {quote.status === "quoted" && quote.amount != null && <span>{quoteStatus.quoted}</span>}
      <span>{quote.source}</span>
      {observedAt && <span>查询于 {observedAt}</span>}
    </span>
  )
}

const ChoiceRow = memo(function ChoiceRow({ kind, title, option, selected, name, onSelect, disabled, conflicts }: {
  kind: ChoiceBlock["kind"]; title: string; option: Option; selected: boolean; name: string
  onSelect: (optionId: string) => void; disabled: boolean; conflicts?: Conflict[]
}) {
  const noticeId = useId()
  const href = safeUrl(option.url)
  const { quote, point } = option
  const route = journey(option)
  const hasPrice = kind !== "plan" && kind !== "other" || !!quote
  const stay = kind === "stay"
  const transport = kind === "transport"
  const mode = transport && option.transportMode
  const segments = mode === "flight" && option.flightSegments && option.flightSegments.length > 1
    ? option.flightSegments : undefined
  const separate = !!segments && option.separateTickets
  const complete = quote?.status === "quoted" && quote.amount != null && !!quote.date &&
    (!route.from?.date || route.from.date === quote.date) && (!quote.visitDate || quote.visitDate === quote.date) &&
    (!stay || (quote.basis === "stay" && !!quote.nights))
  // Keep uncertainty, dates and incomplete quotes in the selection itself. The
  // disclosure is separate so checking a fare never changes the chosen option.
  const unavailable = transport && noSeat(option)
  const foldNote = complete || (transport && !!quote) || (quote?.status === "starting" && !!quote.date && !!quote.visitDate)
  const details = foldNote || !!option.description || !!href || !!segments || !!(transport && option.tags?.length)
  const dayInHeading = !!(route.day && details && hasDayLabel(title, route.day))
  const sameTrain = mode === "train" && option.tags?.some(tag => tag.includes("同车分段"))
  const service = sameTrain ? option.title.replace(/^([A-Z0-9]+)\s*→\s*\1$/i, "$1") : option.title
  const subtitle = option.subtitle !== option.title && option.subtitle !== "无可售席别" ? option.subtitle : undefined
  const duration = transport && option.durationMinutes ? durationLabel(option.durationMinutes) : undefined
  const tags = option.tags?.filter(tag => {
    if (segments && /^经停(?:或换乘)?\s*\d+\s*次$/.test(tag)) return false
    if (separate && tag === "分开出票") return false
    if (transport && /^(?:价格待核|待核实|价格不完整|无可售席别)$/.test(tag)) return false
    return !duration || (tag !== duration && tag.replace(/\s/g, "") !== option.durationMinutes + "分钟")
  })
  const secondary = (tag: string) => transport && (/^(?:静音车厢|智能动车组|复兴号|和谐号)$/.test(tag)
    || (sameTrain && /^(?:高铁|动车)$/.test(tag)))
  const extra = tags?.filter(secondary)
  const fare = transport && (sameTrain ? subtitle?.replace(/^([^/·\s]+)\s*\/\s*\1(?=\s|$)/, "$1") : subtitle)
  const compact = transport && !!(route.from || route.to) && !point
  const missingConnection = mode === "flight" && !segments && tags?.some(t => /^(?:经停|中转)\s*\d/.test(t)) &&
    /^[A-Z0-9]{2}\d+\s*[·→]\s*[A-Z0-9]{2}\d+/i.test(option.title)
  const note = separate ? quote?.note?.replace(/^分开出票[，、。\s]*/, "") : quote?.note
  const fareId = useId()
  const describedBy = [selected && conflicts?.length && noticeId, details && fare && fareId].filter(Boolean).join(" ")
  return (
    <Card shadow="none" radius="lg" className="tj-option" data-selected={selected}
      data-compact={compact || undefined} data-unavailable={unavailable || undefined}>
      <label className="tj-option-pick">
        <input type="radio" name={name} value={option.id} checked={selected} disabled={disabled || unavailable}
          aria-describedby={describedBy || undefined}
          onChange={() => onSelect(option.id)} />
        <span className="tj-radio" aria-hidden><Check size={13} strokeWidth={3} /></span>
        <span className="tj-option-body">
          <span className="tj-offer-name">
            <strong>
              {mode === "flight" && <Plane size={17} role="img" aria-label="飞机" />}
              {mode === "train" && <TrainFront size={17} role="img" aria-label="火车" />}
              {service}
            </strong>
            {option.recommended && !unavailable && <Chip as="span" size="sm" color="primary"
              classNames={{ base: "tj-rec", content: "tj-rec-label" }}>推荐</Chip>}
            {duration && <small>{duration}</small>}
            {segments && <small className="tj-change">{transferLabel(segments)}</small>}
            {missingConnection && <small>中转地和时长待核</small>}
            {separate && (foldNote || !quote?.note?.includes("分开出票")) &&
              <small className="tj-separate">分开出票</small>}
            {tags?.map((tag, i) => !secondary(tag) && !(missingConnection && /^(?:经停|中转)/.test(tag)) &&
              <small key={i} className={/换乘|同车分段|换站/.test(tag) ? "tj-change" : undefined}>{tag}</small>)}
            {route.day && !dayInHeading && <small>{route.day}</small>}
          </span>
          {hasPrice && <Amount quote={quote} separate={separate} unavailable={unavailable} />}
          <Times option={option} route={route} />
          {fare && <span className="tj-fare" id={fareId}>{fare}</span>}
          {subtitle && !fare && <span className="tj-subtitle">{subtitle}</span>}
          {quote && !complete && <>
            <QuoteDates quote={quote} departureDate={route.from?.date} />
            {!foldNote && quote.note && <span className="tj-price-note">{quote.note}</span>}
            {!details && <QuoteSource quote={quote} />}
          </>}
        </span>
      </label>
      {(details || point) && (
        <div className="tj-option-links">
          {details && (
            <details className={stay ? "tj-stay-details" : "tj-option-details"}>
              <summary>
                <span className="tj-more">
                  <span className="tj-sr">{service} </span>
                  {segments ? "航段详情" : stay && complete ? "核价详情" : "详情"} <ChevronDown size={14} aria-hidden />
                </span>
              </summary>
              <div className="tj-offer-detail">
                {segments && <FlightSegments segments={segments} separate={separate} />}
                {dayInHeading && !segments && <time className="tj-evidence" dateTime={route.day}>出发日 {route.day}</time>}
                {!!extra?.length && <p className="tj-note">{extra.join(" · ")}</p>}
                {option.description && !(unavailable && option.description === "无可售席别") &&
                  <p className="tj-note">{option.description}</p>}
                {quote && <>
                  <QuoteSource quote={quote} />
                  {complete && <QuoteDates quote={quote} departureDate={route.from?.date} />}
                  {foldNote && note && <p className="tj-price-note">{unavailable
                    ? "查询时未找到可售席别，请重新查询余票。" : note}</p>}
                  {complete && stay && !quote.note?.includes("多间房") && <p>多间房请另核总价</p>}
                </>}
                {href && <a href={href} target="_blank" rel="noopener noreferrer">
                  查看来源 <ExternalLink size={12} aria-hidden />
                </a>}
              </div>
            </details>
          )}
          {point && (
            <LocationLink point={point} from={selected && stay ? "住宿" : undefined}>
              {point.name === option.title ? <>
                <MapPin size={13} aria-hidden />
                {point.coordinateSystem ? "查看位置" : "大致位置"} <ExternalLink size={12} aria-hidden />
              </> : undefined}
            </LocationLink>
          )}
        </div>
      )}
      {transport && <ChoiceConflicts id={noticeId} conflicts={conflicts} />}
    </Card>
  )
})

const PREVIEW_LENGTH = 4

function OrderMenu({ block, view, onOrder }: {
  block: ChoiceBlock; view: ReturnType<typeof orderTransport>; onOrder: (order: TransportOrder) => void
}) {
  const labels: Record<TransportOrder, string> = {
    recommended: block.options.some(option => option.recommended) ? "推荐优先" : "默认排序",
    price: "低价优先", departure: "早出发", arrival: "早到达", duration: "耗时最短",
    train: "火车优先", flight: "飞机优先",
  }
  const title = block.title + "排序"
  return (
      <Dropdown placement="bottom-end" classNames={{ content: "tj-order-menu" }}>
        <DropdownTrigger>
          <Button type="button" variant="flat" size="sm" radius="full" className="tj-order-button"
            aria-label={title + "，当前" + labels[view.current]}>
            <ArrowDownWideNarrow size={16} aria-hidden /> {labels[view.current]}
          </Button>
        </DropdownTrigger>
        <DropdownMenu aria-label={title} selectionMode="single" disallowEmptySelection selectedKeys={[view.current]}
          onAction={key => {
            const order = view.available.find(item => item === key)
            if (order) onOrder(order)
          }}>
          {view.available.map(key => <DropdownItem key={key}>{labels[key]}</DropdownItem>)}
        </DropdownMenu>
      </Dropdown>
  )
}

export function Choices({ block, labelledBy, onAction, disabled, conflicts }: Actions & {
  block: ChoiceBlock; labelledBy: string; conflicts?: Conflict[]
}) {
  const [expanded, setExpanded] = useState(false)
  const [order, setOrder] = useState<TransportOrder>("recommended")
  const [times, setTimes] = useState(allTimes)
  const name = useId()
  const view = useMemo(() => block.kind === "transport" && block.options.length > 1
    ? orderTransport(block.options, order) : undefined, [block.kind, block.options, order])
  // A workspace re-render can replace the save callback without changing any fares.
  const save = useRef(onAction)
  useLayoutEffect(() => { save.current = onAction }, [onAction])
  const onSelect = useCallback((optionId: string) => {
    save.current?.({ type: "select", blockId: block.id, optionId })
  }, [block.id])
  const timed = useMemo(() => ({
    departures: !!view?.options.some(o => o.departureAt),
    arrivals: !!view?.options.some(o => o.arrivalAt),
  }), [view])
  const filtering = (timed.departures || timed.arrivals) && !!filterLabel(times)
  const options = useMemo(() => {
    const rows = view?.options ?? block.options
    return filtering ? rows.filter(o => matchesTime(o, times)) : rows
  }, [block.options, view, times, filtering])
  const selected = filtering && block.options.find(o => o.id === block.selectedId)
  const preview = block.kind === "transport" ? null : new Set(options.slice(0, PREVIEW_LENGTH).map(option => option.id))
  // Keep the current selection visible even if it isn't one of the first options.
  if (preview && block.selectedId && options.some(option => option.id === block.selectedId)) preview.add(block.selectedId)
  const hidden = preview ? options.length - preview.size : 0
  const [regular, unavailable] = useMemo(() => {
    if (block.kind !== "transport") return [options, []] as const
    const regular: Option[] = [], unavailable: Option[] = []
    for (const o of options) (noSeat(o) ? unavailable : regular).push(o)
    return [regular, unavailable] as const
  }, [block.kind, options])
  const showRow = (option: Option) => (
    <ChoiceRow key={option.id} kind={block.kind} title={block.title} option={option} name={name}
      selected={option.id === block.selectedId} onSelect={onSelect} disabled={!onAction || !!disabled}
      conflicts={option.id === block.selectedId ? conflicts : undefined} />
  )
  return (
    <>
      {view && (timed.departures || timed.arrivals || view.available.length > 1) && (
        <div className="tj-order">
          {(timed.departures || timed.arrivals) && <TimeMenu title={block.title} value={times}
            onChange={setTimes} count={options.length} {...timed} />}
          {view.available.length > 1 && <OrderMenu block={block} view={view} onOrder={setOrder} />}
        </div>
      )}
      {filtering && <ActiveTimes value={times} onChange={setTimes} count={options.length}
        selection={selected && !options.includes(selected) ? selected.title : undefined} />}
      <div className="tj-options" role="radiogroup" aria-labelledby={labelledBy} id={name}
        data-long-list={block.kind === "transport" && options.length > 40 ? true : undefined}>
        {regular.map(option => (!preview || expanded || preview.has(option.id)) && showRow(option))}
        {!!unavailable.length && (
          <details className="tj-unavailable" open={!regular.length || unavailable.some(o => o.id === block.selectedId)}>
            <summary>未查到可售席别 · {unavailable.length} 项 <ChevronDown size={15} aria-hidden /></summary>
            <div className="tj-options" data-long-list={unavailable.length > 40 || undefined}>
              {unavailable.map(showRow)}
            </div>
          </details>
        )}
      </div>
      {hidden > 0 && (
        <Button type="button" color="primary" variant="light" className="tj-expand" aria-controls={name}
          aria-expanded={expanded} onPress={() => setExpanded(value => !value)}>
          {expanded ? "收起其他方案" : `再看 ${hidden} 个方案`} <ChevronDown size={16} aria-hidden />
        </Button>
      )}
    </>
  )
}
