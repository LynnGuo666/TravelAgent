import type { Page, Task } from '@travel/domain'
import { Button } from '@heroui/react'
import { useId, useState } from 'react'
import { CalendarDays, ChevronDown, GitCompareArrows, MapPin, Users } from 'lucide-react'
import { isTerminal } from '@travel/sdk'
import { Spinner } from './primitives'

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

export function Waiting({ task, tickets = false }: { task: Task | null; tickets?: boolean }) {
  const active = task && !isTerminal(task.status)
  const title = {
    queued: tickets ? '查票请求已收到' : '已收到你的旅行想法',
    running: tickets ? '正在查询班次和票价' : '正在规划你的旅行',
    needs_input: '再告诉我一点细节',
    completed: tickets ? '暂无查票结果' : '还没有生成行程',
    cancelled: tickets ? '查询已停止' : '已停止本次规划',
    failed: tickets ? '暂时没能查到班次' : '暂时没能生成行程',
  }
  return (
    <div className="waiting" role="status">
      <div className="waiting-view">
        {active && <Spinner />}
        <h1>{task ? title[task.status] : '等待规划'}</h1>
        <p>
          {task?.error ||
            task?.reply ||
            task?.progress ||
            (tickets ? '班次将在这里呈现。' : '行程内容将在这里呈现。')}
        </p>
        {active && <small>可稍后在「我的行程」查看。</small>}
      </div>
    </div>
  )
}
