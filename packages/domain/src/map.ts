import type { Block, Page, Point } from './index.js'

type Route = Extract<Block, { type: 'map' }>
type Group = Extract<Block, { type: 'choices' }>
type Stop = Route['points'][number]
const key = (p: Point) => JSON.stringify([p.lat, p.lng, p.name, p.coordinateSystem])

/**
 * Link single hotel pins by exact supplier identity. A comparison map containing
 * several options from the same group is intentionally static. Missing coordinates
 * keep a position in the route, never the coordinates from the previous selection.
 */
export function resolveRoute(page: Page, route: Route): Route {
  const stays = page.blocks.filter((b): b is Group => b.type === 'choices' && b.kind === 'stay')
  const groups = new Map(stays.map((s) => [s.id, s]))
  const candidates = new Map<string, string>()
  for (const stay of stays) {
    const keys = new Set(stay.options.flatMap((o) => (o.point ? [key(o.point)] : [])))
    const locations = new Set(route.points.map(key).filter((k) => keys.has(k)))
    if (locations.size !== 1) continue
    const point = stay.options.find((o) => o.id === stay.selectedId)?.point
    if (!point || !locations.has(key(point))) continue
    const k = key(point)
    candidates.set(k, candidates.has(k) ? '' : stay.id)
  }
  const stops: Array<Stop | { choiceId: string }> = route.points.slice()
  for (const slot of [...(route.unlocated ?? [])].sort((a, b) => a.index - b.index)) {
    stops.splice(slot.index, 0, { choiceId: slot.choiceId })
  }
  const points: Stop[] = []
  const unlocated: NonNullable<Route['unlocated']> = []
  for (const [index, stop] of stops.entries()) {
    const id = stop.choiceId || ('lat' in stop ? candidates.get(key(stop)) : undefined)
    if (!id) {
      if ('lat' in stop) points.push(stop)
      continue
    }
    const group = groups.get(id)
    const point = group?.options.find((o) => o.id === group.selectedId)?.point
    if (point) points.push({ ...point, choiceId: id })
    else unlocated.push({ choiceId: id, index })
  }
  const { unlocated: _previous, ...base } = route
  return unlocated.length ? { ...base, points, unlocated } : { ...base, points }
}
