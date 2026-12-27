import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, ClipboardCopy } from 'lucide-react'
import type { Snapshot, TravelClient, Trip, Version } from '@travel/sdk'
import { errorMessage } from './client'
import { Dialog, Notice, Spinner } from './primitives'
import { formatTime } from './utils'

export function ShareDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const link = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<'copied' | 'manual' | null>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setStatus('copied')
    } catch {
      link.current?.focus()
      link.current?.select()
      setStatus('manual')
    }
  }

  return (
    <Dialog title="分享行程" onClose={onClose}>
      <p>拥有链接的人可以查看对话、修改和确认这份行程，后续调整也会同步。请只分享给信任的人。</p>
      <label className="field">
        协作链接
        <input ref={link} type="text" value={url} readOnly onFocus={(event) => event.target.select()} />
      </label>
      {status === 'manual' && <Notice>浏览器无法自动复制，请手动复制链接。</Notice>}
      <div className="dialog-actions">
        <button className="button secondary" type="button" onClick={onClose}>
          关闭
        </button>
        <button className="button primary" type="button" onClick={copy}>
          {status === 'copied' ? (
            <>
              <Check size={16} />
              已复制
            </>
          ) : (
            <>
              <ClipboardCopy size={16} />
              复制链接
            </>
          )}
        </button>
      </div>
    </Dialog>
  )
}

export function HistoryDialog({
  api,
  trip,
  onClose,
  onView,
}: {
  api: TravelClient
  trip: Trip
  onClose: () => void
  onView: (snapshot: Snapshot | null) => void
}) {
  const [versions, setVersions] = useState<Version[]>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState<number | null>(null)
  const request = useRef<AbortController | null>(null)
  const id = trip.id

  useEffect(() => {
    const controller = new AbortController()
    api
      .listVersions(id, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setVersions(data.versions)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error))
      })
    return () => {
      controller.abort()
      request.current?.abort()
    }
  }, [id, api])

  async function open(revision: number) {
    if (pending !== null) return
    if (revision === trip.revision) return onView(null)
    const controller = new AbortController()
    request.current = controller
    setError('')
    setPending(revision)
    try {
      const snapshot = await api.getVersion(id, revision, { signal: controller.signal })
      if (!controller.signal.aborted) onView(snapshot)
    } catch (error) {
      if (controller.signal.aborted) return
      setError(errorMessage(error))
      setPending(null)
    }
  }

  return (
    <Dialog title="历史版本" drawer onClose={onClose}>
      <p>点开任意版本查看。恢复旧版本时，当前内容仍会保留在历史记录里。</p>
      {error && <Notice>{error}</Notice>}
      {!versions && !error && <Spinner />}
      {versions?.length === 0 && <p>还没有保存的版本。</p>}
      <ol className="versions">
        {versions?.map((item) => (
          <li key={item.revision}>
            <button type="button" disabled={pending !== null} onClick={() => open(item.revision)}>
              <div>
                <div className="version-time">
                  <b>V{item.revision}</b>
                  <time dateTime={item.createdAt}>{formatTime(item.createdAt)}</time>
                  {item.revision === trip.revision && <small>当前</small>}
                </div>
                <span>{item.summary || '行程更新'}</span>
              </div>
              {item.revision === pending ? <Spinner /> : <ChevronRight size={17} />}
            </button>
          </li>
        ))}
      </ol>
    </Dialog>
  )
}
