import { useEffect, useState } from 'react'
import { LogOut } from 'lucide-react'
import { Dialog, Notice, Spinner } from './primitives'

function clearDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key === 'travel:draft' || key.startsWith('travel:message:')) sessionStorage.removeItem(key)
    }
  } catch {
    // Private browsing may disable session storage.
  }
}

const eventName = 'travel:session'
export function useSessionSync(ownerPage: boolean) {
  useEffect(() => {
    if (!ownerPage) return
    function recheck(event: PageTransitionEvent) {
      if (event.persisted) location.reload()
    }
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(eventName)
    channel?.addEventListener('message', (event) => {
      if (event.data === 'logout') {
        clearDrafts()
        location.replace('/')
      }
    })
    window.addEventListener('pageshow', recheck)
    return () => {
      channel?.close()
      window.removeEventListener('pageshow', recheck)
    }
  }, [ownerPage])
}

export function Logout() {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function logout() {
    if (pending) return
    setPending(true)
    setFailed(false)
    try {
      const response = await fetch('/v1/session', {
        method: 'DELETE',
        credentials: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw new Error('无法结束会话')
      clearDrafts()
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(eventName)
        channel.postMessage('logout')
        channel.close()
      }
      location.replace('/')
    } catch {
      setFailed(true)
      setPending(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="icon-button"
        aria-label="退出登录"
        title="退出登录"
        onClick={() => setOpen(true)}
      >
        <LogOut size={17} />
      </button>
      {open && (
        <Dialog title="退出登录？" pending={pending} onClose={() => setOpen(false)}>
          <p>这台设备上的未发送草稿会清空。行程和偏好会继续保留。</p>
          {failed && <Notice>暂时无法退出，请检查网络后重试。</Notice>}
          <div className="dialog-actions">
            <button
              className="button secondary"
              disabled={pending}
              type="button"
              onClick={() => setOpen(false)}
            >
              取消
            </button>
            <button className="button primary" disabled={pending} type="button" onClick={logout}>
              {pending && <Spinner />}确认退出
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
