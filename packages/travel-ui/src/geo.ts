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
