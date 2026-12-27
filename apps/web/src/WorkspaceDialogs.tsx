import { Button } from '@heroui/react'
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
      <p>持链接者可查看对话、修改并确认行程。只分享给信任的人。</p>
      <label className="field">
        协作链接
        <input ref={link} type="text" value={url} readOnly onFocus={(event) => event.target.select()} />
      </label>
      {status === 'manual' && <Notice>浏览器无法自动复制，请手动复制链接。</Notice>}
      <div className="dialog-actions">
        <Button
          variant="bordered"
          color="primary"
          className="button secondary"
          type="button"
          onPress={onClose}
        >
          关闭
        </Button>
        <Button color="primary" className="button primary" type="button" onPress={copy}>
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
        </Button>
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
      <p>恢复旧版会另存为新版本。</p>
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
