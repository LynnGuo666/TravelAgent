import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ChartNoAxesColumn, LogOut, RefreshCw, ScanSearch } from 'lucide-react'
import type { AdminOverview } from '@travel/domain'
import { Brand, Notice, Spinner } from '../primitives'
import { AdminError, adminApi, type Diagnosis } from './api'
import { Diagnostics, Overview } from './Overview'
import './admin.css'

const sections = [
  ['overview', '运行概况', ChartNoAxesColumn],
  ['diagnostics', '联网自检', ScanSearch],
] as const
const eventName = 'travel:admin:session'
type Action = 'read' | 'login' | 'logout' | 'diagnose'
type Page = (typeof sections)[number][0]

export default function Admin() {
  const [data, setData] = useState<AdminOverview>()
  const [login, setLogin] = useState(false)
  const [page, setPage] = useState<Page>('overview')
  const [report, setReport] = useState<Diagnosis>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<Action | null>('read')
  const active = useRef<AbortController | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)

  const run = useCallback(async (action: Action, operation: (signal: AbortSignal) => Promise<void>) => {
    // Signing out also invalidates a long-running check and any late response.
    if (active.current && action !== 'logout') return
    active.current?.abort()
    const current = new AbortController()
    active.current = current
    setBusy(action)
    setError('')
    try {
      await operation(current.signal)
    } catch (cause) {
      if (current.signal.aborted) return
      const status = cause instanceof AdminError ? cause.status : 0
      if (status === 401 || status === 404) {
        setData(undefined)
        setReport(undefined)
        setLogin(status === 401)
        setPage('overview')
        if (status === 404) setError('管理功能尚未开启。请在服务端配置 TRAVEL_ADMIN_PASSWORD 后重试。')
        else if (action === 'login') setError('管理口令有误，请重新输入。')
        else if (action !== 'read') setError('管理会话已过期，请重新登录。')
      } else if (status === 429) setError('请求过于频繁，请稍后再试。')
      else if (action === 'logout') setError('退出失败，请检查网络并重试。')
      else setError('管理请求未完成，请检查服务状态和网络后重试。')
    } finally {
      if (active.current === current) {
        active.current = null
        setBusy(null)
      }
    }
  }, [])

  const read = useCallback(async (signal: AbortSignal) => {
    const latest = await adminApi.read(signal)
    if (!signal.aborted) setData(latest)
  }, [])

  useEffect(() => {
    document.title = '管理 · 旅笺'
    void run('read', read)
    function recheck(event: PageTransitionEvent) {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', recheck)
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel(eventName)
      channel.current.onmessage = (event) => {
        if (event.data === 'logout') location.replace('/admin')
      }
    }
    return () => {
      active.current?.abort()
      active.current = null
      channel.current?.close()
      window.removeEventListener('pageshow', recheck)
    }
  }, [read, run])

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const key = String(new FormData(form).get('key') ?? '')
    form.reset()
    if (!key) return
    void run('login', async (signal) => {
      await adminApi.login(key, signal)
      await read(signal)
    })
  }

  function signOut() {
    void run('logout', async (signal) => {
      await adminApi.logout(signal)
      channel.current?.postMessage('logout')
      location.replace('/admin')
    })
  }

  function diagnose() {
    void run('diagnose', async (signal) => {
      setReport(undefined)
      const result = await adminApi.diagnose(signal)
      if (!signal.aborted) setReport(result)
    })
  }

  if (!data)
    return (
      <main className="admin-login center-state">
        <Brand />
        <h1>服务管理</h1>
        {login ? (
          <>
            <p>请使用独立的管理口令登录。</p>
            <form onSubmit={signIn} autoComplete="off">
              <label className="field">
                管理口令
                <input
                  name="key"
                  type="password"
                  required
                  autoComplete="off"
                  disabled={!!busy}
                  placeholder="请输入管理口令"
                />
              </label>
              {error && <Notice>{error}</Notice>}
              <button type="submit" className="button primary" disabled={!!busy}>
                {busy && <Spinner />}登录管理后台
              </button>
            </form>
          </>
        ) : busy ? (
          <Spinner />
        ) : (
          <>
            <Notice>{error}</Notice>
            <button type="button" className="button secondary" onClick={() => void run('read', read)}>
              重试
            </button>
          </>
        )}
      </main>
    )

  return (
    <main className="admin">
      <header>
        <Brand compact />
        <button type="button" className="button" disabled={!!busy} onClick={() => void run('read', read)}>
          {busy === 'read' ? <Spinner /> : <RefreshCw size={16} />}刷新
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={!!busy && busy !== 'diagnose'}
          onClick={signOut}
        >
          <LogOut size={16} />
          退出管理
        </button>
      </header>
      <div className="admin-title">
        <h1>服务管理</h1>
        <span className={data.aiConfigured ? '' : 'admin-warning'}>
          {data.aiConfigured ? 'AI 已配置' : 'AI 未配置'}
        </span>
        <span>{data.remote ? '远程网关' : '本地数据源'}</span>
      </div>
      <nav aria-label="管理功能">
        {sections.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            aria-current={page === id ? 'page' : undefined}
            onClick={() => setPage(id)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      {error && <Notice>{error}</Notice>}
      {page === 'overview' && <Overview data={data} />}
      {page === 'diagnostics' && (
        <Diagnostics disabled={!!busy} running={busy === 'diagnose'} onRun={diagnose} report={report} />
      )}
    </main>
  )
}
