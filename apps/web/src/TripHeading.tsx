import type { Page } from '@travel/domain'
import { Button } from '@heroui/react'
import { useId, useState } from 'react'
import { CalendarDays, ChevronDown, GitCompareArrows, MapPin, Users } from 'lucide-react'

type HeadingProps = {
  page: Page
  demo: boolean
  comparing?: boolean
  onCompare?: () => void
}

export function TripHeading({ page, demo, comparing, onCompare }: HeadingProps) {
  const { startDate, endDate } = page
  const [expanded, setExpanded] = useState(false)
  const intro = useId()
  const dates = [
    startDate,
    endDate && endDate !== startDate
      ? startDate?.slice(0, 4) === endDate.slice(0, 4)
        ? endDate.slice(5)
        : endDate
      : '',
  ]
    .filter(Boolean)
    .join(' – ')
    .replaceAll('-', '.')
  return (
    <header className="trip-heading">
      <div className="trip-title">
        <h1>{page.title}</h1>
        {onCompare && (
          <Button
            size="sm"
            color="primary"
            variant="flat"
            className="revision-trigger"
            onPress={onCompare}
            aria-label={comparing ? '与当前版对照' : '查看改动'}
            aria-haspopup="dialog"
          >
            <GitCompareArrows size={15} />
            <span>{comparing ? '与当前版对照' : '查看改动'}</span>
          </Button>
        )}
      </div>
      <div className="trip-meta">
        {demo && <span className="sample-note">示例行程</span>}
        {page.destination && !page.title.includes(page.destination) && (
          <span>
            <MapPin size={15} />
            {page.destination}
          </span>
        )}
        {dates && (
          <span>
            <CalendarDays size={15} />
            {dates}
          </span>
        )}
        {page.travellers && (
          <span>
            <Users size={15} />
            {page.travellers} 人
          </span>
        )}
        {(page.subtitle || page.summary) && (
          <Button
            variant="light"
            size="sm"
            color="primary"
            className="trip-intro-trigger"
            aria-expanded={expanded}
            aria-controls={intro}
            onPress={() => setExpanded(!expanded)}
          >
            简介 <ChevronDown size={15} aria-hidden />
          </Button>
        )}
      </div>
      {(page.subtitle || page.summary) && (
        <div id={intro} hidden={!expanded} className="trip-intro">
          {page.subtitle && <p>{page.subtitle}</p>}
          {page.summary && page.summary !== page.subtitle && <p>{page.summary}</p>}
        </div>
      )}
    </header>
  )
}
