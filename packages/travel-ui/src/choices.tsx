import type { Block, Option, Quote } from "@travel/domain"
import { ArrowRight, Check, ChevronDown, ExternalLink } from "lucide-react"
import { useId, useState } from "react"
import { departure, money, observedTime, quoteBasis, quoteStatus, safeUrl } from "./format.js"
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
  if (quote?.amount == null) return <span className="tj-no-price">价格待查</span>
  return (
    <span className="tj-price">
      <strong>{money(quote.amount, quote.currency)}{quote.status === "starting" && " 起"}</strong>
      <small>{quoteBasis(quote)}</small>
    </span>
  )
}

function QuoteSource({ quote, departureDate }: { quote: Quote; departureDate?: string }) {
  const observedAt = observedTime(quote.observedAt)
  const dateInSchedule = quote.status === "quoted" && quote.date === departureDate
  return (
    <span className="tj-evidence">
      <span className={quote.status === "quoted" ? "tj-quoted" : "tj-verify"}>
        {quote.amount == null ? "暂无报价" : quoteStatus[quote.status]}
      </span>
      <span>{quote.source}</span>
      {quote.visitDate && (
        <span>计划游玩 <time dateTime={quote.visitDate}>{quote.visitDate}</time></span>
      )}
      {quote.date && !dateInSchedule && (quote.date !== quote.visitDate || quote.status === "starting") && (
        <span>{quote.status === "starting" ? "起价对应 " : "价格日期 "}<time dateTime={quote.date}>{quote.date}</time></span>
      )}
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
  const { quote } = option
  const route = journey(option)
  const hasPrice = block.kind !== "plan" && block.kind !== "other" || !!quote
  // Keep missing or unverified prices and their explanations in the main card.
  // Never try to extract a nightly rate by parsing the supplier's prose.
  const showDetails = block.kind === "stay" && quote?.basis === "stay" && quote.status === "quoted" &&
    quote.amount != null && !!quote.date && !!quote.nights && !!quote.note
  return (
    <div className="tj-option" data-selected={selected}>
      <label className="tj-option-pick">
        <input type="radio" name={name} value={option.id} checked={selected} disabled={!onAction || disabled}
          aria-describedby={selected && conflicts?.length ? noticeId : undefined}
          onChange={() => onAction?.({ type: "select", blockId: block.id, optionId: option.id })} />
        <span className="tj-radio" aria-hidden><Check size={13} strokeWidth={3} /></span>
        <span className="tj-option-body">
          <span className="tj-offer-head">
            <span className="tj-offer-name">
              <strong>{option.title}</strong>
              {option.recommended && <span className="tj-rec">推荐</span>}
              {option.tags?.map((tag, i) => <small key={i}>{tag}</small>)}
              {route.day && <small>{route.day}</small>}
            </span>
            {hasPrice && <Amount quote={quote} />}
          </span>
          <Times option={option} route={route} />
          {option.subtitle && <span className="tj-subtitle">{option.subtitle}</span>}
          {option.description && <span className="tj-note">{option.description}</span>}
          {quote && <QuoteSource quote={quote} departureDate={route.from?.date} />}
          {quote?.note && !showDetails && <span className="tj-price-note">{quote.note}</span>}
        </span>
      </label>
      {showDetails && (
        <details className="tj-stay-details">
          <summary>
            <span><span className="tj-sr">{option.title} </span>核价详情 <ChevronDown size={14} aria-hidden /></span>
            多间房请另核总价
          </summary>
          <p className="tj-price-note">{quote.note}</p>
        </details>
      )}
      {(option.point || href) && (
        <div className="tj-option-links">
          {option.point && <LocationLink point={option.point} from={selected && block.kind === "stay" ? "住宿" : undefined} />}
          {href && <a href={href} target="_blank" rel="noopener noreferrer">
            查看来源 <ExternalLink size={12} aria-hidden />
          </a>}
        </div>
      )}
      {block.kind === "transport" && <ChoiceConflicts id={noticeId} conflicts={selected ? conflicts : undefined} />}
    </div>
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
        <button type="button" className="tj-expand" aria-controls={name} aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起其他方案" : `再看 ${hidden} 个方案`} <ChevronDown size={16} aria-hidden />
        </button>
      )}
    </>
  )
}
