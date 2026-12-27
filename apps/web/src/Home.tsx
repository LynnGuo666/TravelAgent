import { Button, Textarea } from '@heroui/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Link,
  Map,
  NotebookTabs,
  SlidersHorizontal,
  Users,
  Wallet,
} from 'lucide-react'
import type { TripSummary } from '@travel/domain'
import { client, errorMessage, newKey, tripPath, type Config } from './client'
import { EditDetail, Preferences, type Details, type Setting } from './Preferences'
import { Brand, Dialog, Notice, Spinner } from './primitives'
import { formatTime, readSetting, saveSetting, shortDate } from './utils'
import { Logout } from './Session'
import { Appearance } from './Appearance'
import './home.css'

function TripList({ onClose }: { onClose: () => void }) {
  const [trips, setTrips] = useState<TripSummary[]>()
  const [error, setError] = useState('')
  const [link, setLink] = useState('')
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    client
      .listTrips({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setTrips(result.trips)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error))
      })
    return () => controller.abort()
  }, [])

  function open(event: FormEvent) {
    event.preventDefault()
    const path = tripPath(link)
    if (path) location.assign(path)
    else setInvalid(true)
  }

  return (
    <Dialog drawer title="我的行程" onClose={onClose}>
      <form onSubmit={open} className="link-entry">
        <Link aria-hidden="true" size={17} />
        <input
          type="text"
          placeholder="粘贴行程链接"
          aria-label="粘贴行程链接"
          value={link}
          onChange={(event) => {
            setLink(event.target.value)
            setInvalid(false)
          }}
        />
        <Button
          isIconOnly
          radius="full"
          variant="light"
          color="primary"
          type="submit"
          isDisabled={!link.trim()}
          className="icon-button"
          aria-label="打开行程链接"
        >
          <ArrowRight size={18} />
        </Button>
      </form>
      {invalid && <Notice>请粘贴包含 /t/ 和行程编号的链接。</Notice>}
      {error && <Notice>{error}</Notice>}
      {!trips && !error && <Spinner />}
      {trips && trips.length === 0 && (
        <div className="empty-trips">
          <Map size={32} />
          <h3>还没有行程</h3>
          <p>查过的班次和行程会保存在这里。</p>
          <Button color="primary" type="button" onPress={onClose} className="button primary">
            新对话
          </Button>
        </div>
      )}
      <div className="trip-list">
        {trips?.map((trip) => (
          <a key={trip.id} href={'/t/' + encodeURIComponent(trip.id)}>
            <div>
              <strong>{trip.title}</strong>
              <small>
                {trip.demo ? '示例 · ' : ''}
                {trip.confirmed ? '已确认 · ' : ''}
                {formatTime(trip.updatedAt)}
              </small>
            </div>
            <ChevronRight size={18} />
          </a>
        ))}
      </div>
    </Dialog>
  )
}

export function Home({ config }: { config: Config }) {
  const [draft, setDraft] = useState(() => readSetting('draft') || '')
  const [pending, setPending] = useState<'demo' | 'create' | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [panel, setPanel] = useState<'trips' | 'preferences' | null>(null)
  const [details, setDetails] = useState<Details>({})
  const [setting, setSetting] = useState<Setting | null>(null)
  const previous = useRef<{ body: string; key: string } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const disabled = !config.aiConfigured || !!pending

  useEffect(() => {
    function resume(event: PageTransitionEvent) {
      if (!event.persisted) return
      setPending(null)
      setDraft(readSetting('draft') || '')
      previous.current = null
    }
    window.addEventListener('pageshow', resume)
    return () => window.removeEventListener('pageshow', resume)
  }, [])
  useEffect(() => {
    saveSetting('draft', draft || null)
  }, [draft])
  useEffect(() => {
    if (!saved) return
    const id = setTimeout(() => setSaved(false), 3000)
    return () => clearTimeout(id)
  }, [saved])

  async function create(demo = false) {
    if (pending || (!demo && !config.aiConfigured)) return
    if (!demo && !draft.trim()) {
      input.current?.focus()
      setError('先说说你想去哪里。')
      return
    }
    if (!demo && draft.trim().length > 8000) {
      setError('请将内容缩短至 8000 字以内。')
      return
    }
    setError('')
    setPending(demo ? 'demo' : 'create')
    try {
      const payload = demo
        ? { message: '浏览示例', demo: true }
        : { message: draft.trim(), preferences: details }
      const body = JSON.stringify(payload)
      if (previous.current?.body !== body) previous.current = { body, key: newKey() }
      const task = await client.createTask(payload, { idempotencyKey: previous.current.key })
      if (!demo) saveSetting('draft', null)
      location.assign('/t/' + encodeURIComponent(task.tripId))
    } catch (error) {
      setError(errorMessage(error))
      setPending(null)
    }
  }

  return (
    <main className="home">
      <div className="panorama" aria-hidden="true" />
      <header className="home-nav">
        <Brand />
        <nav aria-label="个人中心">
          <Appearance />
          <Button
            variant="light"
            color="primary"
            className="button"
            aria-label="旅行偏好"
            type="button"
            onPress={() => setPanel('preferences')}
          >
            <SlidersHorizontal size={17} />
            <span>旅行偏好</span>
          </Button>
          <Button
            variant="bordered"
            color="primary"
            className="button secondary"
            type="button"
            onPress={() => setPanel('trips')}
          >
            <NotebookTabs size={17} />
            我的行程
          </Button>
          {config.authRequired && <Logout />}
        </nav>
      </header>
      <section className="greeting">
        <h1>
          下一站，想去
          <span>
            哪里
            <svg aria-hidden="true" viewBox="0 0 118 12" fill="none">
              <path d="M2 10Q56 -1 116 6Q60 4 2 12Z" fill="var(--primary)" />
            </svg>
          </span>
          ？
        </h1>
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault()
            void create()
          }}
        >
          <Textarea
            minRows={3}
            maxRows={7}
            classNames={{ inputWrapper: 'plain-editor' }}
            aria-label="描述你的旅行需求"
            value={draft}
            ref={input}
            isDisabled={!!pending}
            onValueChange={(value) => {
              setDraft(value)
              setError('')
            }}
            maxLength={8000}
            placeholder="查票、找住处，或聊聊你想怎么玩…"
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                event.key === 'Enter' &&
                !event.shiftKey &&
                !matchMedia('(pointer: coarse)').matches
              ) {
                event.preventDefault()
                void create()
              }
            }}
          />
          <div className="compose-tools">
            <div className="constraints">
              <Button
                variant="light"
                color="primary"
                type="button"
                isDisabled={!!pending}
                className={details.startDate ? 'chosen' : ''}
                onPress={() => setSetting('dates')}
              >
                <CalendarDays size={16} />
                {details.startDate
                  ? shortDate(details.startDate) + (details.endDate ? '–' + shortDate(details.endDate) : '')
                  : '日期'}
              </Button>
              <Button
                variant="light"
                color="primary"
                type="button"
                isDisabled={!!pending}
                className={details.travellers ? 'chosen' : ''}
                onPress={() => setSetting('travellers')}
              >
                <Users size={16} />
                {details.travellers ? details.travellers + ' 人' : '人数'}
              </Button>
              <Button
                variant="light"
                color="primary"
                type="button"
                isDisabled={!!pending}
                className={details.budget ? 'chosen' : ''}
                onPress={() => setSetting('budget')}
              >
                <Wallet size={16} />
                {details.budget ? '¥' + details.budget.toLocaleString('zh-CN') : '预算'}
              </Button>
            </div>
            <Button
              color="primary"
              aria-label="发送"
              type="submit"
              isDisabled={disabled}
              className="button primary send-request"
            >
              <span>发送</span>
              {pending === 'create' ? <Spinner /> : <ArrowUp size={20} />}
            </Button>
          </div>
        </form>

        {error && <Notice>{error}</Notice>}
        {!config.aiConfigured && (
          <p className="unconfigured" role="status">
            AI 暂未配置，可先体验示例。
          </p>
        )}
        <Button
          variant="light"
          color="primary"
          className="example-link"
          type="button"
          isDisabled={!!pending}
          onPress={() => void create(true)}
        >
          {pending === 'demo' ? <Spinner /> : <BookOpen size={16} />} 示例行程 <ArrowRight size={15} />
        </Button>
      </section>
      <footer className="home-footer">
        <a href="/admin">管理</a>
      </footer>
      {panel === 'trips' && <TripList onClose={() => setPanel(null)} />}
      {panel === 'preferences' && (
        <Preferences onClose={() => setPanel(null)} onSaved={() => setSaved(true)} />
      )}
      {setting && (
        <EditDetail
          setting={setting}
          details={details}
          onSave={setDetails}
          onClose={() => setSetting(null)}
        />
      )}
      {saved && (
        <span className="toast" role="status">
          <CircleCheck size={17} />
          已保存旅行偏好
        </span>
      )}
    </main>
  )
}
