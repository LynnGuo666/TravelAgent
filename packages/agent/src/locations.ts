import type { Block, Page, Point } from '@travel/domain'

type Timeline = Extract<Block, { type: 'timeline' }>
type SavedPoint = Point & { choiceId?: string }

// Scoped to the immutable input revision. A p-reference is a position in the
// previous page and never identifies a quotation or a point from another trip.
export const savedRef = (blockIndex: number, index: number) => 'p' + (blockIndex + 1) + '.' + (index + 1)

export function describeSavedPoints(block: Block, blockIndex: number) {
  if (block.type === 'map')
    return { ...block, points: block.points.map((p, i) => ({ ...p, pointRef: savedRef(blockIndex, i) })) }
  if (block.type === 'timeline')
    return {
      ...block,
      items: block.items.map((item, i) =>
        item.point && !item.choiceId ? { ...item, pointRef: savedRef(blockIndex, i) } : item,
      ),
    }
  return block
}

export function lookupPoint(page: Page | null, ref: string, map: boolean): SavedPoint | undefined {
  const [section, entry] = ref.slice(1).split('.').map(Number)
  const block = page?.blocks[section - 1]
  if (block?.type === 'timeline') {
    const item = block.items[entry - 1]
    if (!item?.choiceId) return item?.point
  }
  if (block?.type === 'map') {
    const position = block.points[entry - 1]
    // A selected hotel must remain a live choiceId on a timeline.
    if (map || !position?.choiceId) return position
  }
  return undefined
}

// A bare title such as "午餐" can occur at multiple stops. Never guess by
// position, copy from a different day, or silently turn a hotel into a fixed pin.
export function retainedStops(old: Block | undefined, next: { date?: string; items: { title: string }[] }) {
  const retained = new Map<string, Timeline['items'][number]>()
  if (old?.type !== 'timeline' || old.date !== next.date) return retained
  for (const entry of old.items) {
    if (
      entry.choiceId ||
      old.items.filter((row) => row.title === entry.title).length !== 1 ||
      next.items.filter((row) => row.title === entry.title).length !== 1
    )
      continue
    retained.set(entry.title, entry)
  }
  return retained
}
