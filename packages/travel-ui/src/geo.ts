import gcoord from "gcoord"

export type Coordinate = {
  lat: number
  lng: number
  coordinateSystem?: "WGS-84" | "GCJ-02"
}

/** Keep the original supplier coordinates intact. Leaflet's OSM layer uses WGS‑84. */
export function pointForMap(point: Coordinate): [number, number] | null {
  const { lat, lng, coordinateSystem } = point
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85.051129 || Math.abs(lng) > 180) return null
  if (coordinateSystem === "GCJ-02") {
    const [lon, latitude] = gcoord.transform<[number, number]>([lng, lat], gcoord.GCJ02, gcoord.WGS84)
    return [latitude, lon]
  }
  return [lat, lng]
}

/** Keep points on adjacent world copies when a trip crosses the antimeridian. */
export function connectPoints(positions: [number, number][]): [number, number][] {
  let last: number | undefined
  return positions.map(([lat, lng]) => {
    const lon: number = last === undefined ? lng : lng + 360 * Math.round((last - lng) / 360)
    last = lon
    return [lat, lon]
  })
}

type ScreenPoint = { x: number; y: number }
type PinGroup = { anchor: number; indices: number[] }

/**
 * A marker always stays on a real stop. Reserve the selected stop's space first,
 * then group overlapping neighbours around the closest visible pin. Route lines
 * and the station picker continue to use all points in the original order.
 */
export function groupPins(screen: ScreenPoint[], active: number | null): PinGroup[] {
  const groups: PinGroup[] = []
  if (active !== null && screen[active]) groups.push({ anchor: active, indices: [] })
  screen.forEach(({ x, y }, index) => {
    let nearest: PinGroup | undefined
    let best = Infinity
    for (const group of groups) {
      const anchor = screen[group.anchor]!
      const dx = Math.abs(anchor.x - x)
      const dy = Math.abs(anchor.y - y)
      if (dx >= 44 || dy >= 44) continue
      const distance = dx * dx + dy * dy
      if (distance < best) {
        best = distance
        nearest = group
      }
    }
    if (nearest) nearest.indices.push(index)
    else groups.push({ anchor: index, indices: [index] })
  })
  return groups.sort((a, b) => a.anchor - b.anchor)
}

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">
export type Tile = { zoom: number; state: "pending" | "loaded" | "failed" }

/** Leaflet may retain tiles from an older zoom or outside the current screen. */
export function tileCoverage(tiles: (Tile & Box)[], viewport: Box, zoom: number, expired = false) {
  const visible = tiles.filter(tile => tile.zoom === Math.round(zoom) &&
    tile.left < viewport.right && tile.right > viewport.left &&
    tile.top < viewport.bottom && tile.bottom > viewport.top)
  if (!expired && visible.some(tile => tile.state === "pending")) return "waiting"
  const loaded = visible.filter(tile => tile.state === "loaded").length
  if (!loaded) return "no-tiles"
  return loaded === visible.length ? "ready" : "partial"
}
