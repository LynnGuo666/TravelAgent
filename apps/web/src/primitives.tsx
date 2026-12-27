import { useEffect, useId, useRef, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, LoaderCircle, X } from 'lucide-react'

export function Brand({ compact }: { compact?: boolean }) {
  return (
    <a href="/" aria-label="旅笺首页" className={compact ? 'brand compact' : 'brand'}>
      <img src="/mark.svg" width="40" height="40" alt="" />
      <span>旅笺</span>
      {!compact && <small lang="en">Travel Agent</small>}
    </a>
  )
}

type DialogProps = {
  title: string
  children: ReactNode
  onClose: () => void
  pending?: boolean
  drawer?: boolean
}

export function Dialog({ title, children, onClose, pending, drawer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={drawer ? 'modal drawer' : 'modal'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onClose()
      }}
    >
      <div className="dialog-body">
        <div className="dialog-top">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="icon-button"
            disabled={pending}
            aria-label="关闭"
          >
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="notice">
      <AlertCircle aria-hidden="true" size={17} />
      <div>{children}</div>
    </div>
  )
}

export function Spinner() {
  return <LoaderCircle aria-label="处理中" className="spin" size={17} />
}

export function Unavailable({ reason, retry }: { reason: string; retry?: () => void }) {
  return (
    <section className="center-state">
      <Brand />
      <h1>暂时无法打开行程</h1>
      <p role="alert">{reason}</p>
      <div className="dialog-actions">
        {retry && (
          <button className="button secondary" type="button" onClick={retry}>
            重试
          </button>
        )}
        <a className="button primary" href="/">
          返回首页 <ArrowRight size={16} />
        </a>
      </div>
    </section>
  )
}
