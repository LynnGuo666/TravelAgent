import { Button, Card, Chip } from "@heroui/react"
import type { Block, Option, Quote } from "@travel/domain"
import { ArrowRight, Check, ChevronDown, ExternalLink, MapPin } from "lucide-react"
import { useId, useState } from "react"
import { departure, hasDayLabel, money, observedTime, quoteBasis, quoteStatus, safeUrl } from "./format.js"
import type { Actions } from "./page.js"
import { LocationLink } from "./location.js"
import { ChoiceConflicts, type Conflict } from "./timeline.js"

type ChoiceBlock = Extract<Block, { type: "choices" }>

function journey(option: Option) {
  const from = departure(option.departureAt)
  const to = departure(option.arrivalAt)
  return { from, to, day: from?.date === to?.date ? from?.date : undefined }
}

function Times({ option, route }: { option: Option; route: ReturnType<typeof journey> }) {
  const { from, to, day } = route
  const showOrigin = from || option.origin
  const showDestination = to || option.destination
  if (!showOrigin && !showDestination) return null
  return (
    <span className="tj-journey">
      {showOrigin && (
        <span>
          {!day && from?.date && <small>{from.date}</small>}
          {from && <b>{from.time}</b>}
          {option.origin && <span>{option.origin}</span>}
        </span>
      )}
      {showOrigin && showDestination && <ArrowRight size={18} aria-label="到" />}
      {showDestination && (
        <span>
          {!day && to?.date && <small>{to.date}</small>}
          {to && <b>{to.time}</b>}
          {option.destination && <span>{option.destination}</span>}
        </span>
      )}
    </span>
  )
}

function Amount({ quote }: { quote?: Quote }) {
  if (quote?.amount == null) return <span className="tj-no-price">{quote ? "暂无报价" : "价格待查"}</span>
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

function ChoiceRow({ block, option, name, onAction, disabled, conflicts }: Actions & {
  option: Option; block: ChoiceBlock; name: string; conflicts?: Conflict[]
}) {
  const selected = option.id === block.selectedId
  const noticeId = useId()
  const href = safeUrl(option.url)
  const { quote, point } = option
  const route = journey(option)
  const hasPrice = block.kind !== "plan" && block.kind !== "other" || !!quote
  const stay = block.kind === "stay"
  const complete = quote?.status === "quoted" && quote.amount != null && !!quote.date &&
    (!route.from?.date || route.from.date === quote.date) && (!quote.visitDate || quote.visitDate === quote.date) &&
    (!stay || (quote.basis === "stay" && !!quote.nights))
  // Keep uncertainty, dates and incomplete quotes in the selection itself. The
  // disclosure is separate so checking a fare never changes the chosen option.
  const foldNote = complete || (quote?.status === "starting" && !!quote.date && !!quote.visitDate)
  const details = foldNote || !!option.description || !!href
  const dayInHeading = !!(route.day && details && hasDayLabel(block.title, route.day))
  const subtitle = option.subtitle !== option.title ? option.subtitle : undefined
  const fare = block.kind === "transport" && details && subtitle
  const fareId = useId()
  const describedBy = [selected && conflicts?.length && noticeId, fare && fareId].filter(Boolean).join(" ")
  return (
    <Card shadow="none" radius="lg" className="tj-option" data-selected={selected}>
      <label className="tj-option-pick">
        <input type="radio" name={name} value={option.id} checked={selected} disabled={!onAction || disabled}
          aria-describedby={describedBy || undefined}
          onChange={() => onAction?.({ type: "select", blockId: block.id, optionId: option.id })} />
        <span className="tj-radio" aria-hidden><Check size={13} strokeWidth={3} /></span>
        <span className="tj-option-body">
          <span className="tj-offer-name">
            <strong>{option.title}</strong>
            {option.recommended && <Chip as="span" size="sm" color="secondary" variant="flat"
              classNames={{ base: "tj-rec", content: "tj-rec-label" }}>推荐</Chip>}
            {option.tags?.map((tag, i) => <small key={i}>{tag}</small>)}
            {route.day && !dayInHeading && <small>{route.day}</small>}
          </span>
          {hasPrice && <Amount quote={quote} />}
          <Times option={option} route={route} />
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
                {fare && <span className="tj-fare" id={fareId}>{fare}</span>}
                <span className="tj-more">
                  <span className="tj-sr">{option.title} </span>
                  {stay && complete ? "核价详情" : "详情"} <ChevronDown size={14} aria-hidden />
                </span>
              </summary>
              <div className="tj-offer-detail">
                {dayInHeading && <time className="tj-evidence" dateTime={route.day}>出发日 {route.day}</time>}
                {option.description && <p className="tj-note">{option.description}</p>}
                {quote && <>
                  <QuoteSource quote={quote} />
                  {complete && <QuoteDates quote={quote} departureDate={route.from?.date} />}
                  {foldNote && quote.note && <p className="tj-price-note">{quote.note}</p>}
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
      {block.kind === "transport" && <ChoiceConflicts id={noticeId} conflicts={selected ? conflicts : undefined} />}
    </Card>
  )
}

const PREVIEW_LENGTH = 4

export function Choices({ block, labelledBy, onAction, disabled, conflicts }: Actions & {
  block: ChoiceBlock; labelledBy: string; conflicts?: Conflict[]
}) {
  const [expanded, setExpanded] = useState(false)
  const name = useId()
  const preview = new Set(block.options.slice(0, PREVIEW_LENGTH).map(option => option.id))
  // Keep the current selection visible even if it isn't one of the first options.
  if (block.selectedId && block.options.some(option => option.id === block.selectedId)) preview.add(block.selectedId)
  const hidden = block.options.length - preview.size
  return (
    <>
      <div className="tj-options" role="radiogroup" aria-labelledby={labelledBy} id={name}>
        {block.options.map(option =>
          (expanded || preview.has(option.id)) &&
          <ChoiceRow key={option.id} {...{ block, option, name, onAction, disabled, conflicts }} />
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
