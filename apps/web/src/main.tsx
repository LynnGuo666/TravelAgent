import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { HeroUIProvider } from '@heroui/react'
import { TravelClient } from '@travel/sdk'
import { client, errorMessage, type Config } from './client'
import { Brand, Notice, Spinner, Unavailable } from './primitives'
import { useSessionSync } from './Session'
import './hero.css'
import './base.css'
import { Home } from './Home'

const Workspace = lazy(() => import('./Workspace'))
const Admin = lazy(() => import('./admin/Admin'))
const route = location.pathname.match(/^\/t\/([\w-]+)\/?$/)
const token = route && new URLSearchParams(location.search).get('k')
const invalidToken = !!token && !/^[A-Za-z0-9_-]{16,256}$/.test(token)
const tripClient =
  token && !invalidToken ? new TravelClient({ baseUrl: location.origin, tripToken: token }) : client

function Login({ onLogin }: { onLogin: () => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const key = String(new FormData(form).get('key') || '').trim()
    if (!key || pending) return
    setPending(true)
    form.reset()
    try {
      await client.createSession(key)
      onLogin()
    } catch {
      setError('无法登录，请检查访问密钥和网络连接。')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="home center-state">
      <div className="panorama" aria-hidden="true" />
      <Brand />
      <form className="login" onSubmit={login}>
        <label className="field">
          访问密钥
          <input
            type="password"
            required
            name="key"
            aria-label="访问密钥"
            placeholder="请输入服务管理员提供的密钥"
            autoComplete="current-password"
          />
        </label>
        {error && <Notice>{error}</Notice>}
        <button type="submit" disabled={pending} className="button primary">
          {pending && <Spinner />}打开旅笺
        </button>
      </form>
    </main>
  )
}

function Bootstrap() {
  const [config, setConfig] = useState<Config>()
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  useSessionSync(!token && !!config?.authRequired)

  useEffect(() => {
    const controller = new AbortController()
    setFailure('')
    client
      .getConfig({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setConfig(result)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFailure(errorMessage(error))
      })
    return () => controller.abort()
  }, [attempt])

  if (invalidToken) return <Unavailable reason="分享链接不完整，请联系分享者重新复制。" />
  if (failure) return <Unavailable reason={failure} retry={() => setAttempt((n) => n + 1)} />
  if (!config)
    return (
      <main className="center-state" aria-busy="true">
        <Spinner />
      </main>
    )
  if (!token && config.authRequired && !config.authenticated)
    return <Login onLogin={() => setAttempt((n) => n + 1)} />
  if (!route)
    return location.pathname === '/' ? (
      <Home config={config} />
    ) : (
      <Unavailable reason="请确认行程链接是否完整。" />
    )

  return <Workspace id={route[1]} api={tripClient} config={config} />
}

createRoot(document.getElementById('root')!).render(
  <HeroUIProvider locale="zh-CN" reducedMotion="user" disableRipple>
    <Suspense
      fallback={
        <main className="center-state" aria-busy="true">
          <Spinner />
        </main>
      }
    >
      {/^\/admin\/?$/.test(location.pathname) ? <Admin /> : <Bootstrap />}
    </Suspense>
  </HeroUIProvider>,
)
