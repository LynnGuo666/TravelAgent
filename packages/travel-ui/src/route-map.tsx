import type { Point } from "@travel/domain"
import { ArrowLeft, ChevronLeft, ChevronRight, LocateFixed, MapPin } from "lucide-react"
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { connectPoints, groupPins, pointForMap, tileCoverage, type Tile } from "./geo.js"
import { LocationLink, pointKey, reveal, type MapControls, type Visit } from "./location.js"

type RouteMapProps = { points: Point[]; label: string; mapId?: string; controls?: MapControls }
type MapStatus = ReturnType<typeof tileCoverage> | "unavailable"

function LeafletRoute({ points, label, mapId, controls }: RouteMapProps) {
  const [back, setBack] = useState<Visit | null>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const mapNode = useRef<HTMLDivElement>(null)
  const refit = useRef<(() => void) | null>(null)
  const selected = useRef<number | null>(null)
  const [nearby, setNearby] = useState<number[]>([])
  const [grouped, setGrouped] = useState(false)
  const [status, setStatus] = useState<MapStatus>("waiting")
  const [active, setActive] = useState<number | null>(null)
  const choose = useCallback((index: number | null) => {
    selected.current = index
    setActive(index)
    refit.current?.()
  }, [])
  const selectorId = useId()
  const route = useMemo(() => {
    const rows = points.flatMap(point => {
      const pos = pointForMap(point)
      return pos ? [{ point, pos }] : []
    })
    return { rows, path: connectPoints(rows.map(row => row.pos)) }
  }, [points])

  // Register before Leaflet's lazy mount. The normal picker and the in-page
  // links share the same filtered rows, including when tiles are unavailable.
  useEffect(() => {
    if (!mapId || !controls) return
    let current: Visit | null = null
    setBack(null)
    controls.set(mapId, visit => {
      const index = route.rows.findIndex(row => pointKey(row.point) === visit.pointKey)
      if (index < 0) return
      current = visit
      choose(index)
      setBack(visit)
      return () => {
        if (current !== visit) return
        current = null
        setBack(null)
        choose(null)
      }
    })
    return () => {
      current = null
      controls.delete(mapId)
    }
  }, [mapId, controls, route, choose])

  useLayoutEffect(() => {
    const button = backButton.current
    const area = mapNode.current
    // The caption can contain many nearby stops or a long supplier note.
    if (back && button && area) reveal(button, area)
  }, [back])

  useEffect(() => {
    const node = mapNode.current
    if (!node || !route.rows.length) return
    let disposed = false
    let resize: ResizeObserver | undefined
    let slowTiles: ReturnType<typeof setTimeout> | undefined
    selected.current = null
    setActive(null)
    setGrouped(false)
    setNearby([])
    setStatus("waiting")
    let destroy: (() => void) | undefined

    const mount = async () => {
      slowTiles = setTimeout(() => {
        if (!disposed) setStatus(current => current === "waiting" ? "no-tiles" : current)
      }, 8000)
      const L = await import("leaflet")
      if (disposed) return
      const map = L.map(node, {
        zoomControl: false, attributionControl: false, scrollWheelZoom: false,
        minZoom: 1, maxZoom: 19, zoomAnimation: false, fadeAnimation: false, zoomSnap: 0.25,
      })
      destroy = () => map.remove()
      L.control.attribution({ prefix: false }).addTo(map)
      L.control.zoom({
        position: "topright", zoomInTitle: "放大地图", zoomOutTitle: "缩小地图",
      }).addTo(map)
      const fit = () => map.fitBounds(route.path, {
        paddingTopLeft: [36, 68], paddingBottomRight: [66, 42], maxZoom: 15, animate: false,
      })
      fit()
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        // OSM receives the website origin, never the itinerary path or share token.
        referrerPolicy: "origin",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      })
      const batch = new Map<HTMLImageElement, Tile>()
      const finish = (expired = false) => {
        if (disposed || !node.clientWidth || !node.clientHeight) return
        const state = tileCoverage(Array.from(batch, ([image, tile]) => {
          const { left, right, top, bottom } = image.getBoundingClientRect()
          return { left, right, top, bottom, ...tile }
        }), node.getBoundingClientRect(), map.getZoom(), expired)
        if (state !== "waiting") clearTimeout(slowTiles)
        setStatus(state)
      }
      const loading = () => {
        if (disposed) return
        clearTimeout(slowTiles)
        setStatus("waiting")
        slowTiles = setTimeout(() => finish(true), 8000)
      }
      // A tileload event covers a single image. The batch load event follows
      // every success and error, including when only part of the base map loads.
      tiles.on({
        loading,
        tileloadstart: ({ tile, coords }) => batch.set(tile, { zoom: coords.z, state: "pending" }),
        tileload: ({ tile, coords }) => batch.set(tile, { zoom: coords.z, state: "loaded" }),
        tileerror: ({ tile, coords }) => batch.set(tile, { zoom: coords.z, state: "failed" }),
        tileabort: ({ tile }) => batch.delete(tile),
        tileunload: ({ tile }) => batch.delete(tile),
        load: () => finish(),
      })
      tiles.addTo(map)
      // Panning across cached tiles need not trigger a new request.
      map.on("moveend", () => tiles.isLoading() ? loading() : finish())
      if (route.path.length > 1) {
        L.polyline(route.path, {
          className: "tj-route", color: "#123e33", weight: 3, opacity: 0.84, dashArray: "5 7", interactive: false,
        }).addTo(map)
      }
      const pins = L.layerGroup().addTo(map)
      let lastZoom: number | undefined
      let lastSelection: number | null = null
      const drawPins = () => {
        const index = selected.current
        if (disposed || (lastZoom === map.getZoom() && lastSelection === index)) return
        lastZoom = map.getZoom()
        lastSelection = index
        const groups = groupPins(route.path.map(p => map.latLngToLayerPoint(p)), index)
        const focused = node.querySelector(".tj-pin:focus")
        pins.clearLayers()
        setGrouped(groups.length < route.rows.length)
        const cluster = groups.find(group => group.anchor === index)
        setNearby(cluster && cluster.indices.length > 1 ? cluster.indices : [])
        for (const { anchor, indices } of groups) {
          const pressed = anchor === index
          const multiple = indices.length > 1
          const ordinal = document.createElement("span")
          ordinal.textContent = multiple && !pressed ? indices.length + "处" : String(anchor + 1)
          const title = (anchor + 1) + " · " + route.rows[anchor]!.point.name
          const marker = L.marker(route.path[anchor]!, {
            title: multiple ? title + " 等 " + indices.length + " 个地点" : title,
            icon: L.divIcon({
              html: ordinal, className: multiple ? "tj-pin tj-pin-group" : "tj-pin",
              iconSize: multiple ? [38, 38] : [32, 32],
            }),
            riseOnHover: true,
          }).addTo(pins)
          const element = marker.getElement()!
          const activate = () => choose(pressed ? indices[(indices.indexOf(anchor) + 1) % indices.length]! : anchor)
          marker.on("click", activate)
          const action = pressed ? "，切换附近地点" : "，放大查看"
          element.setAttribute("aria-label", multiple ? marker.options.title + action : title)
          element.setAttribute("aria-pressed", String(pressed))
          element.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              event.stopPropagation()
              activate()
            }
          })
          if (focused && pressed) element.focus({ preventScroll: true })
        }
      }
      // All points remain selectable even at identical coordinates. Recompute
      // groups only after zoom or selection, not on each tile request or pan.
      map.on("zoomend", drawPins)
      const position = () => {
        if (!node.clientWidth || !node.clientHeight) return
        const target = selected.current === null ? undefined : route.path[selected.current]
        if (target) map.setView(target, Math.max(map.getZoom(), 15), { animate: false })
        else fit()
        drawPins()
      }
      refit.current = position
      position()
      if (typeof ResizeObserver !== "undefined") {
        resize = new ResizeObserver(() => {
          if (disposed) return
          map.invalidateSize()
          position()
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
      refit.current = null
      destroy?.()
    }
  }, [route, choose])

  if (!route.rows.length) return <p className="tj-note">这些坐标超出了当前底图的显示范围。</p>
  const current = active === null ? null : route.rows[active]?.point
  const count = route.rows.length
  const approximate = current ? !current.coordinateSystem : route.rows.some(row => !row.point.coordinateSystem)

  return (
    <figure id={mapId} className="tj-map" data-dense={count > 5}>
      <div className="tj-map-surface">
        <div ref={mapNode} className="tj-canvas" role="region" aria-label={label} />
        <div className="tj-map-actions">
          <button type="button" className="tj-fit" onClick={() => choose(null)}>
            <LocateFixed size={15} aria-hidden />全览
          </button>
          {back && (
            <button type="button" ref={backButton} className="tj-return"
              onClick={() => {
                setBack(null)
                if (back.button.isConnected) reveal(back.button)
              }}
            >
              <ArrowLeft size={15} aria-hidden />返回{back.from}
            </button>
          )}
        </div>
        {status === "waiting" && <span role="status" className="tj-map-pending">正在载入底图…</span>}
        {status !== "waiting" && status !== "ready" && (
          <div className="tj-map-status" role="status">
            {status === "unavailable" && "地图暂时不可用，可在下方查看各站。"}
            {status === "no-tiles" && "底图未加载，仅显示地点连线。"}
            {status === "partial" && "部分底图未加载，可继续查看各站。"}
          </div>
        )}
      </div>
      <figcaption>
        <div className="tj-map-selector">
          <MapPin size={16} aria-hidden />
          <label htmlFor={selectorId} className="tj-sr">查看行程地点</label>
          <select
            id={selectorId} value={active ?? ""}
            onChange={e => choose(e.currentTarget.value === "" ? null : Number(e.currentTarget.value))}
          >
            <option value="">全部 {count} 个地点</option>
            {route.rows.map(({ point }, i) => <option key={i} value={i}>{i + 1} · {point.name}</option>)}
          </select>
          <button type="button" aria-label="上一站" disabled={active === 0}
            onClick={() => choose(active == null ? count - 1 : active - 1)}>
            <ChevronLeft size={17} aria-hidden />
          </button>
          <button type="button" aria-label="下一站" disabled={active === count - 1}
            onClick={() => choose(active == null ? 0 : active + 1)}>
            <ChevronRight size={17} aria-hidden />
          </button>
        </div>
        {nearby.length > 1 && (
          <div className="tj-nearby" role="group" aria-label="重叠的地点">
            {nearby.map(i => (
              <button type="button" key={i} aria-pressed={active === i} onClick={() => choose(i)}>
                {i + 1} · {route.rows[i]?.point.name}
              </button>
            ))}
          </div>
        )}
        <div className="tj-map-note" aria-live="polite">
          {current ? (
            <>
              <span className="tj-sr">已定位{current.name}。</span>
              {current.note && <span>{current.note} </span>}
              <LocationLink point={current}>在地图中打开</LocationLink>
            </>
          ) : count > 1 && "虚线表示访问顺序，实际路线请以导航为准。"}
          {!current && grouped && "点按合并标记可放大查看。"}
          {approximate && <span>{current ? "该地点" : "部分点位"}缺少坐标系标注，按 WGS-84 显示，位置可能有偏差。</span>}
          {count !== points.length && `另有 ${points.length - count} 个坐标超出显示范围。`}
        </div>
      </figcaption>
    </figure>
  )
}

// Refreshing task progress can recreate the page object. Keep the same map and viewport.
export const RouteMap = memo(LeafletRoute, (before, after) =>
  before.controls === after.controls && before.mapId === after.mapId &&
  before.label === after.label && before.points.length === after.points.length &&
  before.points.every((a, i) => {
    const b = after.points[i]!
    return a.lat === b.lat && a.lng === b.lng && a.coordinateSystem === b.coordinateSystem &&
      a.name === b.name && a.note === b.note
  }))
