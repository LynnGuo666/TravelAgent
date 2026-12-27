import type { Action, Block, Page } from "@travel/domain"
import { Checkbox } from "@heroui/react"
import {
  BedDouble, ChevronDown, ClipboardList, Compass, Files, ListChecks, Map,
  NotebookText, Route, Ticket, TriangleAlert, Wallet,
} from "lucide-react"
import { useContext, useId } from "react"
import { Budget } from "./budget.js"
import { Choices } from "./choices.js"
import { dateLabel, hasDayLabel } from "./format.js"
import { MapLinks, useMapLinks } from "./location.js"
import { RouteMap } from "./route-map.js"
import { scheduleLinks, Timeline } from "./timeline.js"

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

function Checklist({ block, onAction, disabled }: Actions & { block: Extract<Block, { type: "checklist" }> }) {
  return (
    <ul className="tj-list">
      {block.items.map(item => (
        <li key={item.id}>
          <Checkbox
            classNames={{ base: "tj-check", wrapper: "tj-check-mark", label: "tj-check-label" }}
            color="primary"
            lineThrough
            isDisabled={!onAction || disabled}
            isSelected={item.checked}
            onValueChange={checked => onAction?.({ type: "check", blockId: block.id, itemId: item.id, checked })}
          >
            {item.text}
          </Checkbox>
        </li>
      ))}
    </ul>
  )
}

function BlockSection({ block, page, onAction, disabled, schedule }: TravelPageProps & {
  block: Block; schedule: ReturnType<typeof scheduleLinks>
}) {
  const links = useContext(MapLinks)
  const target = schedule.targets.get(block.id)
  const labelledBy = useId()
  const Icon = icons[block.type === "choices" ? block.kind : block.type]
  const route = block.type === "choices" && block.kind === "transport" &&
    /^(.*?) · (\d{4}-\d{2}-\d{2})$/.exec(block.title)
  return (
    <section className={`tj-section tj-section--${block.type}`} data-travel-block={block.id} aria-labelledby={labelledBy}
      id={target?.anchor} tabIndex={target ? -1 : undefined}>
      <div className="tj-heading">
        <Icon size={19} aria-hidden />
        <h2 id={labelledBy}>{route ? <>{route[1]} <span className="tj-route-day">· {route[2]}</span></> : block.title}</h2>
        {block.type === "choices" && block.kind === "transport" && block.options.length > 1 && (
          <span className="tj-service-count">共 {block.options.length} 项</span>
        )}
        {block.type === "timeline" && block.date && !hasDayLabel(block.title, block.date) && (
          <time dateTime={block.date} title={block.date}>{dateLabel(block.date)}</time>
        )}
        {block.type === "checklist" && (
          <span aria-live="polite">{block.items.filter(item => item.checked).length} / {block.items.length} 已完成</span>
        )}
      </div>
      {block.type === "text" && <p className="tj-prose">{block.text}</p>}
      {block.type === "timeline" && <Timeline stops={schedule.timelines.get(block.id) ?? []} />}
      {block.type === "map" && (
        <>
          {!!block.points.length && (
            <RouteMap points={block.points} label={block.title} mapId={links?.ids.get(block.id)} controls={links?.controls} />
          )}
          {!!block.unlocated?.length && (
            <p role="status" className="tj-note">所选住宿缺少坐标，地图已隐藏相应位置。请按住宿地址核对。</p>
          )}
        </>
      )}
      {block.type === "checklist" && <Checklist block={block} onAction={onAction} disabled={disabled} />}
      {block.type === "choices" && (
        <Choices block={block} labelledBy={labelledBy} onAction={onAction} disabled={disabled}
          conflicts={schedule.conflicts.get(block.id)} />
      )}
      {block.type === "budget" && <Budget page={page} note={block.note} />}
    </section>
  )
}

/** Data-driven layout. This renderer never evaluates arbitrary HTML or script supplied by the model. */
export function TravelPage({ className, ...props }: TravelPageProps) {
  const { page } = props
  const prefix = useId()
  const schedule = scheduleLinks(page, prefix)
  const links = useMapLinks(page, prefix)
  return (
    <div className={["tj-page", className].filter(Boolean).join(" ")}>
      {!!page.warnings?.length && (
        <aside className="tj-warning tj-reminders" aria-label="行程提醒">
          <TriangleAlert size={17} aria-hidden />
          {page.warnings.length === 1 ? <p>{page.warnings[0]}</p> : (
            <details>
              <summary>
                <span>{page.warnings[0]}</span>
                <span>另 {page.warnings.length - 1} 条 <ChevronDown size={14} aria-hidden /></span>
              </summary>
              <ul>{page.warnings.slice(1).map((message, i) => <li key={i}>{message}</li>)}</ul>
            </details>
          )}
        </aside>
      )}
      <MapLinks.Provider value={links}>
        {page.blocks.map(block => <BlockSection {...props} schedule={schedule} block={block} key={block.id} />)}
      </MapLinks.Provider>
    </div>
  )
}
