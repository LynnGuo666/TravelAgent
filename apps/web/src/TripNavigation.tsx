import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Button } from '@heroui/react'
import type { Page } from '@travel/domain'
import { BedDouble, CalendarDays, ListChecks, Map as MapIcon, Route, Ticket, Wallet } from 'lucide-react'

const sections = {
  transport: ['交通', Route],
  stay: ['住宿', BedDouble],
  timeline: ['日程', CalendarDays],
  ticket: ['门票', Ticket],
  map: ['地图', MapIcon],
  budget: ['费用', Wallet],
  checklist: ['清单', ListChecks],
} as const
type Section = keyof typeof sections

export function tripSections(page: Page) {
  const targets = new Map<Section, string>()
  const entries = new Map<string, Section>()
  for (const block of page.blocks) {
    const kind = block.type === 'choices' ? block.kind : block.type
    if (kind === 'plan' || kind === 'other' || kind === 'text') continue
    entries.set(block.id, kind)
    if (!targets.has(kind)) targets.set(kind, block.id)
  }
  return { entries, targets }
}

type NavigationProps = {
  page: Page
  area: RefObject<HTMLElement | null>
  onJump: (id: string) => void
}

export function TripNavigation({ page, area, onJump }: NavigationProps) {
  const { entries, targets } = useMemo(() => tripSections(page), [page])
  const [current, setCurrent] = useState<Section>()
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    const scroll = area.current
    const bar = nav.current
    if (!scroll || !bar) return
    const blocks = Array.from(scroll.querySelectorAll<HTMLElement>('[data-travel-block]'))
    let frame = 0
    function update() {
      frame = 0
      if (!scroll || !bar || !scroll.clientHeight) return
      const top = bar.getBoundingClientRect().bottom + 40
      const atEnd = scroll.scrollTop > 0 && scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 2
      let visible: Section | undefined
      for (const block of blocks) {
        const kind = entries.get(block.dataset.travelBlock ?? '')
        if (!kind) continue
        if (visible && !atEnd && block.getBoundingClientRect().top > top) break
        visible = kind
      }
      setCurrent(visible)
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const resize = new ResizeObserver(queue)
    resize.observe(scroll)
    blocks.forEach((block) => resize.observe(block))
    scroll.addEventListener('scroll', queue, { passive: true })
    queue()
    return () => {
      resize.disconnect()
      scroll.removeEventListener('scroll', queue)
      cancelAnimationFrame(frame)
    }
  }, [area, entries])
  useEffect(() => {
    const bar = nav.current
    const button = bar?.querySelector<HTMLElement>('[aria-current="location"]')
    if (!bar || !button || bar.scrollWidth <= bar.clientWidth) return
    bar.scrollLeft = button.offsetLeft + (button.clientWidth - bar.clientWidth) / 2
  }, [current])
  if (targets.size < 2) return null
  return (
    <nav ref={nav} aria-label="行程定位" className="trip-sections">
      {[...targets].map(([kind, id]) => {
        const [label, Icon] = sections[kind]
        const active = current === kind
        return (
          <Button
            key={kind}
            variant={active ? 'solid' : 'light'}
            color="primary"
            radius="full"
            size="sm"
            aria-current={active ? 'location' : undefined}
            onPress={() => onJump(id)}
          >
            <Icon size={15} aria-hidden />
            {label}
          </Button>
        )
      })}
    </nav>
  )
}
