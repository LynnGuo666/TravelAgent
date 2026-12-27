import type { Page, Task } from '@travel/domain'
import { CalendarDays, GitCompareArrows, MapPin, Users } from 'lucide-react'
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
      <div className="trip-meta">
        {demo && <span className="sample-note">示例行程</span>}
        {page.destination && (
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
        {onCompare && (
          <button className="revision-trigger" type="button" onClick={onCompare} aria-haspopup="dialog">
            <GitCompareArrows size={15} />
            {comparing ? '与当前版对照' : '查看改动'}
          </button>
        )}
      </div>
      <h1>{page.title}</h1>
      {page.subtitle && <p className="trip-subtitle">{page.subtitle}</p>}
      {page.summary && <p className="trip-summary">{page.summary}</p>}
    </header>
  )
}

export function Waiting({ task }: { task: Task | null }) {
  const active = task && !isTerminal(task.status)
  const title = {
    queued: '已收到你的旅行想法',
    running: '正在规划你的旅行',
    needs_input: '再告诉我一点细节',
    completed: '还没有生成行程',
    cancelled: '已停止本次规划',
    failed: '暂时没能生成行程',
  }
  return (
    <div className="waiting" role="status">
      <div className="waiting-view">
        {active && <Spinner />}
        <h1>{task ? title[task.status] : '等待规划'}</h1>
        <p>{task?.error || task?.reply || task?.progress || '行程内容将在这里呈现。'}</p>
        {active && <small>可以先离开，稍后从「我的行程」回来查看。</small>}
      </div>
    </div>
  )
}
