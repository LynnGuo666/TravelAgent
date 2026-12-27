import { Button, Textarea } from '@heroui/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Compass,
  Link,
  Map,
  NotebookTabs,
  RefreshCw,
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
import { modeFromUrl, modeKeys, modes, type Mode } from './searchMode'
import './home.css'

const travelSuggestions = [
  [
    ['周末去哪儿', '周末想从上海坐高铁去周边玩两天，希望有山有水，不太赶。请帮我比较几个目的地。'],
    ['找一间好住处', '两个人下周末去杭州住两晚，想住在西湖附近，每晚 600 元以内，帮我比较一下酒店。'],
    ['慢游日本', '两个人从上海出发去日本玩 7 天，喜欢自然风景和温泉，希望每天不用早起，总预算两万元。'],
  ],
  [
    ['高铁还是飞机', '下周五从上海去北京，下午三点前要到国贸，请比较高铁和飞机的全程时间与总价。'],
    ['带父母出游', '下个月想带爸妈去厦门玩 4 天，多看海，尽量少走路，安排一下景点和住宿。'],
    ['寻味小城', '从广州出发，找一座高铁 2 小时以内的小城，周末去吃当地小吃和逛菜市场。'],
  ],
]

const ticketSuggestions = [
  [
    ['上午到达', '明天从上海到北京，11 点前到达，优先直达，列出两三班可选的。'],
    ['下班出发', '周五上海到广州，晚上六点以后出发，帮我比较时间和价格。'],
    ['当天往返', '下周三北京到上海出差，当天往返，上午十点前到，晚上七点后回。'],
  ],
  [
    ['预算内', '下周一从上海到北京，单程每人 800 元以内，优先选耗时短的。'],
    ['两人同行', '两个人明天从成都到广州，比较下午出发的班次和两人总价。'],
    ['周末返程', '周日从厦门回上海，晚上九点前到，帮我看看哪些班次合适。'],
  ],
]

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
          <p>规划好的旅程会保存在这里。</p>
          <Button color="primary" type="button" onPress={onClose} className="button primary">
            去规划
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
  const [mode, setMode] = useState(() => modeFromUrl(location.search))
  const { prefix, hint } = modes[mode]
  const tickets = mode !== 'plan'
  const suggestions = tickets ? ticketSuggestions : travelSuggestions
  const [draft, setDraft] = useState(() => readSetting('draft') || '')
  const [pending, setPending] = useState<'demo' | 'create' | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [panel, setPanel] = useState<'trips' | 'preferences' | null>(null)
  const [details, setDetails] = useState<Details>({})
  const [setting, setSetting] = useState<Setting | null>(null)
  const [group, setGroup] = useState(0)
  const previous = useRef<{ body: string; key: string } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const disabled = !config.aiConfigured || !!pending

  function chooseMode(next: Mode) {
    if (pending || next === mode) return
    setMode(next)
    setGroup(0)
    setError('')
    const url = new URL(location.href)
    if (next === 'plan') url.searchParams.delete('mode')
    else url.searchParams.set('mode', next)
    history.replaceState(history.state, '', url)
  }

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
      setError(tickets ? '写下出发地、目的地和日期。' : '先说说你想去哪里。')
      return
    }
    if (!demo && draft.trim().length + prefix.length > 8000) {
      setError('请将内容缩短至 ' + (8000 - prefix.length) + ' 字以内。')
      return
    }
    setError('')
    setPending(demo ? 'demo' : 'create')
    try {
      const payload = demo
        ? { message: '浏览示例', demo: true }
        : { message: prefix + draft.trim(), preferences: details }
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
          {tickets ? '这次，怎么' : '下一站，想去'}
          <span>
            {tickets ? '走' : '哪里'}
            <svg aria-hidden="true" viewBox="0 0 118 12" fill="none">
              <path d="M2 10Q56 -1 116 6Q60 4 2 12Z" fill="var(--primary)" />
            </svg>
          </span>
          ？
        </h1>
        <div className="search-modes" role="group" aria-label="出行需求">
          {modeKeys.map((key) => {
            const { label, icon: Icon } = modes[key]
            return (
              <Button
                key={key}
                type="button"
                radius="full"
                variant={key === mode ? 'solid' : 'light'}
                aria-pressed={key === mode}
                isDisabled={!!pending}
                onPress={() => chooseMode(key)}
              >
                <Icon size={16} aria-hidden />
                {label}
              </Button>
            )
          })}
        </div>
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
            aria-label={tickets ? '描述你的查票需求' : '描述你的旅行需求'}
            value={draft}
            ref={input}
            isDisabled={!!pending}
            onValueChange={(value) => {
              setDraft(value)
              setError('')
            }}
            maxLength={8000 - prefix.length}
            placeholder={hint}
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
              aria-label={tickets ? '查票' : '开始规划'}
              type="submit"
              isDisabled={disabled}
              className="button primary plan-submit"
            >
              <span>{tickets ? '查票' : '开始规划'}</span>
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
        {config.aiConfigured && (
          <div className="suggestions">
            <Compass size={16} aria-hidden="true" />
            <span>试试看</span>
            {suggestions[group].map(([title, message]) => (
              <button
                key={title}
                type="button"
                disabled={!!pending}
                onClick={() => {
                  setDraft(message)
                  setError('')
                  input.current?.focus()
                }}
              >
                {title}
              </button>
            ))}
            <button
              type="button"
              title="换一组灵感"
              aria-label="换一组灵感"
              onClick={() => setGroup((group + 1) % suggestions.length)}
            >
              <RefreshCw size={14} />
            </button>
          </div>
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
