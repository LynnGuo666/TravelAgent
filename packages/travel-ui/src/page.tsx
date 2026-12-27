import type { Action, Block, Page, Point } from "@travel/domain"
import {
  BedDouble, Check, ClipboardList, Compass, Files, ListChecks, Map,
  MapPin, NotebookText, Route, Ticket, TriangleAlert, Wallet,
} from "lucide-react"
import { useId } from "react"
import { Budget } from "./budget.js"
import { Choices } from "./choices.js"
import { dateLabel } from "./format.js"
import { LocationLink, RouteMap } from "./route-map.js"

export interface TravelPageProps {
  page: Page
  /** Omit onAction for a read-only share, revision preview or printout. */
  onAction?: (action: Action) => void
  disabled?: boolean
  className?: string
}

export type Actions = Pick<TravelPageProps, "onAction" | "disabled">

const icons = {
  text: NotebookText, timeline: Compass, map: Map, checklist: ListChecks, budget: Wallet,
  transport: Route, stay: BedDouble, ticket: Ticket, plan: Files, other: ClipboardList,
}

function Timeline({ block }: { block: Extract<Block, { type: "timeline" }> }) {
  return (
    <ol className="tj-stops">
      {block.items.map((item, i) => (
        <li className="tj-stop" key={i}>
          <span className="tj-time">{item.time}</span>
          <span className="tj-dot" aria-hidden />
          <div>
            <h3>{item.title}</h3>
            {item.note && <p className="tj-note">{item.note}</p>}
            {item.point && <StopLink point={item.point} />}
          </div>
        </li>
      ))}
    </ol>
  )
}

function StopLink({ point }: { point: Point }) {
  return <LocationLink point={point}><MapPin size={13} aria-hidden />{point.name}</LocationLink>
}

function Checklist({ block, onAction, disabled }: Actions & { block: Extract<Block, { type: "checklist" }> }) {
  return (
    <ul className="tj-list">
      {block.items.map(item => (
        <li key={item.id}>
          <label className="tj-check">
            <input
              type="checkbox"
              disabled={!onAction || disabled}
              checked={item.checked}
              onChange={event => onAction?.({
                type: "check", blockId: block.id, itemId: item.id, checked: event.currentTarget.checked,
              })}
            />
            <span className="tj-checkbox" aria-hidden><Check size={14} strokeWidth={2.5} /></span>
            <span>{item.text}</span>
          </label>
        </li>
      ))}
    </ul>
  )
}

function BlockSection({ block, page, onAction, disabled }: TravelPageProps & { block: Block }) {
  const labelledBy = useId()
  const Icon = icons[block.type === "choices" ? block.kind : block.type]
  return (
    <section className={`tj-section tj-section--${block.type}`} data-travel-block={block.id} aria-labelledby={labelledBy}>
      <div className="tj-heading">
        <Icon size={19} aria-hidden />
        <h2 id={labelledBy}>{block.title}</h2>
        {block.type === "timeline" && block.date && (
          <time dateTime={block.date} title={block.date}>{dateLabel(block.date)}</time>
        )}
        {block.type === "checklist" && (
          <span aria-live="polite">{block.items.filter(item => item.checked).length} / {block.items.length} 已完成</span>
        )}
      </div>
      {block.type === "text" && <p className="tj-prose">{block.text}</p>}
      {block.type === "timeline" && <Timeline block={block} />}
      {block.type === "map" && <RouteMap points={block.points} label={block.title} />}
      {block.type === "checklist" && <Checklist block={block} onAction={onAction} disabled={disabled} />}
      {block.type === "choices" && (
        <Choices block={block} labelledBy={labelledBy} onAction={onAction} disabled={disabled} />
      )}
      {block.type === "budget" && <Budget page={page} note={block.note} />}
    </section>
  )
}

/** Data-driven layout. This renderer never evaluates arbitrary HTML or script supplied by the model. */
export function TravelPage({ className, ...props }: TravelPageProps) {
  const { page } = props
  return (
    <div className={["tj-page", className].filter(Boolean).join(" ")}>
      {!!page.warnings?.length && (
        <aside className="tj-warning" aria-label="行程提醒">
          <TriangleAlert size={17} aria-hidden />
          <ul>{page.warnings.map((message, i) => <li key={i}>{message}</li>)}</ul>
        </aside>
      )}
      {page.blocks.map(block => <BlockSection {...props} block={block} key={block.id} />)}
    </div>
  )
}
