import type { Page, Point } from "@travel/domain"
import { LocateFixed, MapPin } from "lucide-react"
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { pointForMap } from "./geo.js"

export type Visit = { button: HTMLButtonElement; from: "日程" | "住宿"; pointKey: string }
export type MapControls = Map<string, (visit: Visit) => (() => void) | undefined>

// The map may use a corrected coordinate system or contain two branches with the same name.
// Match the complete supplier identity before any projection or visual grouping.
export const pointKey = (p: Point) => JSON.stringify([p.name, p.lat, p.lng, p.coordinateSystem])

export function useMapLinks(page: Page, prefix: string) {
  const [controls] = useState<MapControls>(() => new Map())
  return useMemo(() => {
    const targets = new Map<string, string>()
    const ids = new Map<string, string>()
    page.blocks.forEach((block, index) => {
      if (block.type !== "map") return
      const id = prefix + "-map-" + index
      ids.set(block.id, id)
      for (const p of block.points) {
        const key = pointKey(p)
        if (!targets.has(key) && pointForMap(p)) targets.set(key, id)
      }
    })
    return { targets, ids, controls }
  }, [page, prefix, controls])
}

export const MapLinks = createContext<ReturnType<typeof useMapLinks> | null>(null)

function Locate({ mapId, controls, point, from }: {
  mapId: string; controls: MapControls; point: Point; from: Visit["from"]
}) {
  const key = pointKey(point)
  const release = useRef<(() => void) | undefined>(undefined)
  // If an option changes, a return button must no longer target that former selection.
  useEffect(() => () => { release.current?.() }, [key, from, mapId])
  return (
    <button
      type="button"
      className="tj-locate"
      aria-label={`在行程地图定位${point.name}`}
      aria-controls={mapId}
      onClick={event => {
        release.current = controls.get(mapId)?.({ pointKey: key, from, button: event.currentTarget })
      }}
    >
      <LocateFixed size={14} aria-hidden />地图定位
    </button>
  )
}

export function reveal(element: HTMLElement, area = element) {
  element.focus({ preventScroll: true })
  area.scrollIntoView({
    block: "center", inline: "nearest",
    behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  })
}

/** Qualify external links even on pages without an interactive map. */
export function LocationLink({ point, children, from }: { point: Point; children?: ReactNode; from?: Visit["from"] }) {
  const links = useContext(MapLinks)
  const coords = pointForMap(point)
  if (!coords) return null
  const [lat, lng] = coords
  const approximate = !point.coordinateSystem
  const mapId = from && links?.targets.get(pointKey(point))
  return (
    <>
      <a
        className="tj-location"
        href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`在 OpenStreetMap 查看${point.name}${approximate ? "的大致位置，坐标系未确认" : ""}（新标签页）`}
      >
        {children ?? (
          <>
            <MapPin size={13} aria-hidden />
            <span>{point.name}{approximate && <small className="tj-approx"> · 大致位置</small>}</span>
          </>
        )}
      </a>
      {mapId && from && links && <Locate mapId={mapId} controls={links.controls} point={point} from={from} />}
    </>
  )
}
