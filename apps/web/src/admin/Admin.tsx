import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Chip, Input } from '@heroui/react'
import { ChartNoAxesColumn, CircleCheck, Database, LogOut, RefreshCw, ScanSearch } from 'lucide-react'
import type { AdminOverview, SourcePolicy } from '@travel/domain'
import { Appearance } from '../Appearance'
import { Brand, Notice, Spinner } from '../primitives'
import { AdminError, adminApi, type CredentialChanges, type Diagnosis } from './api'
import { Diagnostics, Overview } from './Overview'
import { Sources } from './Sources'
import './admin.css'

const sections = [
  ['overview', '运行概况', ChartNoAxesColumn],
  ['sources', '数据源', Database],
  ['diagnostics', '联网自检', ScanSearch],
] as const
const eventName = 'travel:admin:session'
type Action = 'read' | 'login' | 'logout' | 'diagnose' | 'save'
type Page = (typeof sections)[number][0]

export default function Admin() {
  const [data, setData] = useState<AdminOverview>()
  const [login, setLogin] = useState(false)
  const [page, setPage] = useState<Page>('overview')
  const [report, setReport] = useState<Diagnosis>()
  const [draft, setDraft] = useState<SourcePolicy>()
  const [saved, setSaved] = useState('')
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
    setSaved('')
    try {
      await operation(current.signal)
    } catch (cause) {
      if (current.signal.aborted) return
      const status = cause instanceof AdminError ? cause.status : 0
      if (status === 401 || status === 404) {
        setData(undefined)
        setReport(undefined)
        setDraft(undefined)
        setLogin(status === 401)
        setPage('overview')
        if (status === 404) setError('管理功能未开启。请配置 TRAVEL_ADMIN_PASSWORD。')
        else if (action === 'login') setError('管理口令有误，请重新输入。')
        else if (action !== 'read') setError('管理会话已过期，请重新登录。')
      } else if (status === 429)
        setError(
          action === 'diagnose'
            ? '自检正在运行或距上次启动不足 30 秒，请稍后再试。'
            : '请求过于频繁，请稍后再试。',
        )
      else if (action === 'logout') setError('退出失败，请检查网络并重试。')
      else if (action === 'save') setError('未能确认设置是否已保存，请核对服务端配置后重试。')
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
    if (!signal.aborted) {
      setData(latest)
      setReport(undefined)
      setDraft(undefined)
    }
  }, [])

  useEffect(() => {
    if (error) document.querySelector('.admin > .notice')?.scrollIntoView({ block: 'nearest' })
  }, [error])

  useEffect(() => {
    if (!saved) return
    const timeout = window.setTimeout(() => setSaved(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [saved])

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
    const key = String(new FormData(form).get('key') ?? '').trim()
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

  function diagnose(extended: boolean) {
    void run('diagnose', async (signal) => {
      setReport(undefined)
      const result = await adminApi.diagnose(signal, extended)
      if (!signal.aborted) setReport(result)
    })
  }

  function save(credentials?: CredentialChanges) {
    if (!data || data.remote || (credentials && (!data.canSaveCredentials || draft))) return
    const update = { revision: data.revision, policy: draft ?? data.policy, credentials }
    void run('save', async (signal) => {
      const result = await adminApi.save(update, signal)
      if (signal.aborted) return
      setData(result.data)
      setReport(undefined)
      setDraft(undefined)
      if (result.conflict) setError('设置已在别处更改。本次未保存，请核对最新配置后重试。')
      else setSaved(credentials ? '已更新凭据设置' : '已保存数据源设置')
    })
  }

  if (!data)
    return (
      <main className="admin-login center-state">
        <Appearance />
        <Brand />
        <h1>服务管理</h1>
        {login ? (
          <form onSubmit={signIn} autoComplete="off">
            <Input
              name="key"
              label="管理口令"
              type="password"
              isRequired
              variant="bordered"
              color="primary"
              autoComplete="off"
              isDisabled={!!busy}
              classNames={{ input: 'text-base' }}
            />
            {error && <Notice>{error}</Notice>}
            <Button type="submit" color="primary" fullWidth isLoading={!!busy}>
              登录管理后台
            </Button>
          </form>
        ) : busy ? (
          <Spinner />
        ) : (
          <>
            <Notice>{error}</Notice>
            <Button type="button" variant="flat" color="primary" onPress={() => void run('read', read)}>
              重试
            </Button>
          </>
        )}
      </main>
    )

  return (
    <main className="admin">
      <header>
        <Brand compact />
        <Appearance />
        <Button
          type="button"
          className="admin-refresh"
          aria-label="刷新"
          title="刷新"
          color="primary"
          variant="light"
          isLoading={busy === 'read'}
          isDisabled={!!busy || !!draft}
          onPress={() => void run('read', read)}
          startContent={busy === 'read' ? undefined : <RefreshCw size={16} />}
        >
          <span className="admin-refresh-label">刷新</span>
        </Button>
        <Button
          type="button"
          color="primary"
          variant="flat"
          isDisabled={!!busy && busy !== 'diagnose'}
          onPress={signOut}
          startContent={<LogOut size={16} />}
        >
          退出管理
        </Button>
      </header>
      <div className="admin-title">
        <h1>服务管理</h1>
        <Chip size="sm" variant="flat" color={data.aiConfigured ? 'primary' : 'secondary'}>
          {data.aiConfigured ? 'AI 已配置' : 'AI 未配置'}
        </Chip>
        <Chip size="sm" variant="flat">
          {data.remote ? '远程网关' : '本地数据源'}
        </Chip>
      </div>
      <nav aria-label="管理功能">
        {sections.map(([id, label, Icon]) => (
          <Button
            type="button"
            key={id}
            variant="light"
            radius="none"
            isDisabled={busy === 'save'}
            aria-current={page === id ? 'page' : undefined}
            onPress={() => setPage(id)}
            startContent={<Icon size={17} />}
          >
            {label}
          </Button>
        ))}
      </nav>
      {error && <Notice>{error}</Notice>}
      {draft && page !== 'sources' && (
        <Notice>
          数据源设置未保存
          <Button
            type="button"
            size="sm"
            variant="light"
            color="secondary"
            onPress={() => setPage('sources')}
          >
            返回编辑
          </Button>
        </Notice>
      )}
      {page === 'overview' && <Overview data={data} />}
      {page === 'sources' && (
        <Sources
          data={data}
          draft={draft}
          busy={!!busy}
          saving={busy === 'save'}
          onDraft={setDraft}
          onSave={save}
        />
      )}
      {page === 'diagnostics' && (
        <Diagnostics
          disabled={!!busy || !!draft}
          running={busy === 'diagnose'}
          onRun={diagnose}
          report={report}
        />
      )}
      {busy === 'save' && !draft && (
        <span className="toast" role="status">
          <Spinner />
          正在更新凭据
        </span>
      )}
      {saved && (
        <span className="toast" role="status">
          <CircleCheck size={17} />
          {saved}
        </span>
      )}
    </main>
  )
}
