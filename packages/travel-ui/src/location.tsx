import type { Point } from "@travel/domain"
import { MapPin } from "lucide-react"
import { type ReactNode } from "react"
import { pointForMap } from "./geo.js"

/** Retain the map's precise source coordinates but qualify every external link, including pages without a map. */
export function LocationLink({ point, children }: { point: Point; children?: ReactNode }) {
  const coords = pointForMap(point)
  if (!coords) return null
  const [lat, lng] = coords
  const approximate = !point.coordinateSystem
  return (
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
  )
}
