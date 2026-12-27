import type { Point } from "@travel/domain"
import type { Map as LeafletMap, Marker } from "leaflet"
import { ChevronLeft, ChevronRight, LocateFixed, MapPin } from "lucide-react"
import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { connectPoints, pointForMap } from "./geo.js"

export function LocationLink({ point, children }: { point: Point; children: ReactNode }) {
  const coords = pointForMap(point)
  if (!coords) return null
  const [lat, lng] = coords
  return (
    <a
      className="tj-location"
      href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`在 OpenStreetMap 查看${point.name}（新标签页）`}
    >
      {children}
    </a>
  )
}

type RouteMapProps = { points: Point[]; label: string }
type MapStatus = "waiting" | "ready" | "no-tiles" | "unavailable"

function LeafletRoute({ points, label }: RouteMapProps) {
  const mapNode = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const markers = useRef<Marker[]>([])
  const [status, setStatus] = useState<MapStatus>("waiting")
  const [active, setActive] = useState<number | null>(null)
  const selectorId = useId()
  const route = useMemo(() => {
    const rows = points.flatMap(point => {
      const pos = pointForMap(point)
      return pos ? [{ point, pos }] : []
    })
    return { rows, path: connectPoints(rows.map(row => row.pos)) }
  }, [points])

  useEffect(() => {
    const node = mapNode.current
    if (!node || !route.rows.length) return
    let disposed = false
    let resize: ResizeObserver | undefined
    let slowTiles: ReturnType<typeof setTimeout> | undefined
    setActive(null)
    setStatus("waiting")

    const mount = async () => {
      slowTiles = setTimeout(() => {
        if (!disposed) setStatus(current => current === "waiting" ? "no-tiles" : current)
      }, 8000)
      const L = await import("leaflet")
      if (disposed) return
      const map = L.map(node, {
        zoomControl: false, attributionControl: false, scrollWheelZoom: false,
        minZoom: 1, maxZoom: 19, zoomAnimation: false,
      })
      mapRef.current = map
      L.control.attribution({ prefix: false }).addTo(map)
      L.control.zoom({
        position: "topright", zoomInTitle: "放大地图", zoomOutTitle: "缩小地图",
      }).addTo(map)
      const fit = () => map.fitBounds(route.path, { padding: [55, 55], maxZoom: 15, animate: false })
      fit()
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        // OSM receives the website origin, never the itinerary path or share token.
        referrerPolicy: "origin",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      })
      tiles.on("tileload", () => { if (!disposed) setStatus("ready") })
      tiles.on("tileerror", () => {
        if (!disposed) setStatus(current => current === "ready" ? current : "no-tiles")
      })
      tiles.addTo(map)
      if (route.path.length > 1) {
        L.polyline(route.path, {
          color: "#123e33", weight: 3, opacity: 0.84, dashArray: "5 7", interactive: false,
        }).addTo(map)
      }
      markers.current = route.rows.map(({ point }, i) => {
        const ordinal = document.createElement("span")
        ordinal.textContent = String(i + 1)
        const marker = L.marker(route.path[i]!, {
          title: point.name,
          icon: L.divIcon({ html: ordinal, className: "tj-pin", iconSize: [32, 32] }),
          riseOnHover: true,
        }).addTo(map)
        marker.getElement()?.setAttribute("aria-label", `${i + 1} · ${point.name}`)
        marker.getElement()?.setAttribute("aria-pressed", "false")
        marker.on("click", () => setActive(i))
        return marker
      })
      if (typeof ResizeObserver !== "undefined") {
        resize = new ResizeObserver(() => {
          if (disposed) return
          map.invalidateSize()
          if (node.clientWidth && node.clientHeight) fit()
        })
        resize.observe(node)
      }
    }
    const start = () => { void mount().catch(() => { if (!disposed) setStatus("unavailable") }) }
    let visibility: IntersectionObserver | undefined
    if (typeof IntersectionObserver === "undefined") {
      start()
    } else {
      visibility = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return
        visibility?.disconnect()
        start()
      })
      visibility.observe(node)
    }
    return () => {
      disposed = true
      visibility?.disconnect()
      clearTimeout(slowTiles)
      resize?.disconnect()
      mapRef.current?.remove()
      mapRef.current = null
      markers.current = []
    }
  }, [route])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    markers.current.forEach((marker, i) => {
      marker.setZIndexOffset(i === active ? 1000 : 0)
      marker.getElement()?.setAttribute("aria-pressed", String(i === active))
    })
    if (active == null) return
    const point = route.path[active]
    if (point) map.panTo(point, { animate: false })
  }, [active, route, status])

  if (!route.rows.length) return <p className="tj-note">这些坐标超出了当前底图的显示范围。</p>
  const current = active === null ? null : route.rows[active]?.point
  const count = route.rows.length
  const fitRoute = () => {
    setActive(null)
    mapRef.current?.fitBounds(route.path, { padding: [55, 55], maxZoom: 15, animate: false })
  }

  return (
    <figure className="tj-map">
      <div className="tj-map-surface">
        <div ref={mapNode} className="tj-canvas" role="region" aria-label={label} />
        <button type="button" className="tj-fit" onClick={fitRoute}>
          <LocateFixed size={15} aria-hidden />全览
        </button>
        {status === "waiting" && <span role="status" className="tj-map-pending">正在载入底图…</span>}
        {(status === "no-tiles" || status === "unavailable") && (
          <div className="tj-map-status" role="status">
            {status === "unavailable" ? "地图暂时不可用，可在下方查看各站。" : "底图未加载，仅显示地点连线。"}
          </div>
        )}
      </div>
      <figcaption>
        <div className="tj-map-selector">
          <MapPin size={16} aria-hidden />
          <label htmlFor={selectorId} className="tj-sr">查看行程地点</label>
          <select
            id={selectorId} value={active ?? ""}
            onChange={e => e.currentTarget.value === "" ? fitRoute() : setActive(Number(e.currentTarget.value))}
          >
            <option value="">全部 {count} 个地点</option>
            {route.rows.map(({ point }, i) => <option key={i} value={i}>{i + 1} · {point.name}</option>)}
          </select>
          <button type="button" aria-label="上一站" disabled={active === 0}
            onClick={() => setActive(active == null ? count - 1 : active - 1)}>
            <ChevronLeft size={17} aria-hidden />
          </button>
          <button type="button" aria-label="下一站" disabled={active === count - 1}
            onClick={() => setActive(active == null ? 0 : active + 1)}>
            <ChevronRight size={17} aria-hidden />
          </button>
        </div>
        <div className="tj-map-note" aria-live="polite">
          {current
            ? <>{current.note && <span>{current.note} </span>}<LocationLink point={current}>在地图中打开</LocationLink></>
            : count > 1 && "虚线表示访问顺序，实际路线请以导航为准。"}
          {!current && route.rows.some(row => !row.point.coordinateSystem) && "部分点位缺少坐标系标注，按 WGS-84 显示。"}
          {count !== points.length && `另有 ${points.length - count} 个坐标超出显示范围。`}
        </div>
      </figcaption>
    </figure>
  )
}

// Refreshing task progress can recreate the page object. Keep the same map and viewport.
export const RouteMap = memo(LeafletRoute, (before, after) =>
  before.label === after.label && before.points.length === after.points.length &&
  before.points.every((a, i) => {
    const b = after.points[i]!
    return a.lat === b.lat && a.lng === b.lng && a.coordinateSystem === b.coordinateSystem &&
      a.name === b.name && a.note === b.note
  }))
