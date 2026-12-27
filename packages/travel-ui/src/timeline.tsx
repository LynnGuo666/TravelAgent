import { resolveTimeline, type Page } from "@travel/domain"
import { ArrowRight, ExternalLink, Link2, MapPin, TriangleAlert } from "lucide-react"
import { LocationLink } from "./location.js"

type Target = { anchor: string; label: string }
export type Conflict = { anchor: string; text: string }
type Stop = ReturnType<typeof resolveTimeline>[number] & { anchor: string; target?: Target }

/** Use component-local anchors. Model-generated IDs never become document IDs or hrefs. */
export function scheduleLinks(page: Page, prefix: string) {
  const targets = new Map<string, Target>()
  const timelines = new Map<string, Stop[]>()
  const conflicts = new Map<string, Conflict[]>()
  page.blocks.forEach((block, index) => {
    if (block.type !== "choices" || !["stay", "transport"].includes(block.kind)) return
    targets.set(block.id, { anchor: prefix + "-choice-" + index, label: block.kind === "stay" ? "住宿" : "班次" })
  })
  page.blocks.forEach((block, index) => {
    if (block.type !== "timeline") return
    const stops = resolveTimeline(page, block).map((item, i) => {
      const anchor = prefix + "-stop-" + index + "-" + i
      const target = item.choiceId ? targets.get(item.choiceId) : undefined
      if (target && item.choiceId && item.conflict) {
        const group = conflicts.get(item.choiceId) ?? []
        group.push({ anchor, text: item.conflict })
        conflicts.set(item.choiceId, group)
      }
      return { ...item, anchor, target }
    })
    timelines.set(block.id, stops)
  })
  return { targets, timelines, conflicts }
}

function Warning({ text, anchor }: { text: string; anchor?: string }) {
  return (
    <div className="tj-warning tj-conflict">
      <TriangleAlert size={16} aria-hidden />
      <div>
        <strong>时间冲突</strong>
        <p>{text}</p>
        {anchor && <a className="tj-related" href={"#" + anchor}>查看相关日程 <ArrowRight size={14} aria-hidden /></a>}
      </div>
    </div>
  )
}

export function ChoiceConflicts({ id, conflicts }: { id: string; conflicts?: Conflict[] }) {
  return (
    <div id={id} aria-live="polite" aria-atomic="true">
      {conflicts?.map(warning => <Warning key={warning.anchor} {...warning} />)}
    </div>
  )
}

export function Timeline({ stops }: { stops: Stop[] }) {
  return (
    <ol className="tj-stops">
      {stops.map((item) => (
        <li className="tj-stop" key={item.anchor} id={item.anchor} tabIndex={item.target ? -1 : undefined}>
          <span className="tj-time">{item.time}</span>
          <span className="tj-dot" aria-hidden />
          <div>
            <h3>{item.activity && item.activity !== item.title && `${item.activity} · `}{item.title}</h3>
            {item.note && <p className="tj-note">{item.note}</p>}
            {(item.point || item.target) && (
              <div className="tj-stop-links">
                {item.point && (
                  <LocationLink point={item.point} from="日程">
                    {item.title.includes(item.point.name) ? <>
                      <MapPin size={13} aria-hidden />
                      {item.point.coordinateSystem ? "位置" : "大致位置"}
                      <ExternalLink size={12} aria-hidden />
                    </> : undefined}
                  </LocationLink>
                )}
                {item.target && (
                  <a className="tj-related" href={"#" + item.target.anchor}
                    aria-label={`随所选${item.target.label}更新，查看${item.target.label}选项`}>
                    <Link2 size={14} aria-hidden />所选{item.target.label}
                  </a>
                )}
              </div>
            )}
            {item.conflict && <Warning text={item.conflict} />}
          </div>
        </li>
      ))}
    </ol>
  )
}
