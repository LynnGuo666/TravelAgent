import { Button } from '@heroui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  CircleCheck,
  History,
  List,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react'
import { TravelApiError, type Action, type Snapshot, type TravelClient, type Trip } from '@travel/sdk'
import { BudgetShortcut } from './BudgetShortcut'
import { TravelPage } from '@travel/travel-ui'
import '@travel/travel-ui/styles.css'
import { errorMessage, newKey, type Config } from './client'
import { Conversation } from './Conversation'
import { Appearance } from './Appearance'
import { Brand, Dialog, Notice, Spinner, Unavailable } from './primitives'
import { TripHeading, Waiting } from './TripHeading'
import { TripNavigation } from './TripNavigation'
import { ticketView } from './ticketView'
import { useTrip } from './useTrip'
import { HistoryDialog, ShareDialog } from './WorkspaceDialogs'
import { RevisionDialog } from './RevisionDialog'
import './workspace.css'

type Props = { id: string; api: TravelClient; config: Config }

export default function Workspace(props: Props) {
  const context = useTrip(props.id, props.api)
  if (!context.trip)
    return context.failure ? (
      <Unavailable reason={context.failure} retry={context.refresh} />
    ) : (
      <main className="center-state" aria-busy="true">
        <Spinner />
      </main>
    )
  return <Desk {...props} {...context} trip={context.trip} />
}

type DeskProps = Props & ReturnType<typeof useTrip> & { trip: Trip }

function Desk({ id, api, trip, busy, config, refresh, publish, failure }: DeskProps) {
  const [preview, setPreview] = useState<Snapshot | null>(null)
  const [panel, setPanel] = useState<'share' | 'history' | 'changes' | null>(null)
  const [approval, setApproval] = useState<{ action: 'confirm' | 'restore'; revision: number } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [collapsed, setCollapsed] = useState(false)
  const [tab, setTab] = useState(trip.page && trip.task?.status !== 'needs_input' ? 'plan' : 'chat')
  const documentArea = useRef<HTMLElement>(null)
  const previousTask = useRef(trip.task)
  const lastSubmission = useRef<{ body: string; key: string } | null>(null)
  const lock = useRef(false)
  const source = preview?.page ?? trip.page
  const request = trip.messages.find((message) => message.role === 'user')?.content
  const { mode, page } = useMemo(() => ticketView(source, request), [source, request])
  const tickets = mode !== 'plan'
  const createLabel = tickets ? '再次查票' : '新建行程'
  const outlineOnly = trip.demo || Boolean(preview)
  const disabled = pending || busy
  const task = trip.task
  const revision = trip.revision

  useEffect(() => {
    document.title = trip.title + ' · 旅笺'
  }, [trip.title])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), 2400)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => {
    const last = previousTask.current
    previousTask.current = task
    if (preview || !task || (last?.id === task.id && last.status === task.status)) return
    if (task.status === 'completed' && page) {
      setTab('plan')
      documentArea.current?.scrollTo({ top: 0 })
      setToast(tickets ? '班次已更新' : '行程已更新')
    } else if (task.status === 'needs_input' || task.status === 'failed') {
      setTab('chat')
      setCollapsed(false)
    }
  }, [task, preview, page, tickets])

  async function write(operation: () => Promise<void>) {
    if (lock.current) return false
    lock.current = true
    setError('')
    setPending(true)
    try {
      await operation()
      return true
    } catch (error) {
      setError(errorMessage(error))
      if (error instanceof TravelApiError && error.status === 409) await refresh()
      return false
    } finally {
      setPending(false)
      lock.current = false
    }
  }

  function handleAction(action: Action) {
    if (preview || disabled) return
    void write(async () => {
      publish(await api.applyAction(id, { revision, action }))
      setToast('已保存')
    })
  }

  function send(message: string) {
    return write(async () => {
      const body = JSON.stringify({ message, revision })
      if (lastSubmission.current?.body !== body) lastSubmission.current = { body, key: newKey() }
      const task = await api.sendMessage(
        id,
        { message, revision },
        { idempotencyKey: lastSubmission.current.key },
      )
      lastSubmission.current = null
      publish({
        ...trip,
        task,
        messages: [...trip.messages, { role: 'user', content: message, createdAt: task.createdAt }],
      })
      await refresh()
    })
  }

  function cancel() {
    if (!task || !busy) return
    void write(async () => {
      const stopped = await api.cancelTask(task.id)
      publish({ ...trip, task: stopped })
      await refresh()
    })
  }

  function approve() {
    if (!approval || busy) return
    const { action, revision } = approval
    setApproval(null)
    void write(async () => {
      if (action === 'restore' && preview) {
        publish(await api.restoreVersion(id, { revision, targetRevision: preview.version.revision }))
        view(null)
        setToast('已恢复为新版本')
      } else if (action === 'confirm') {
        publish(await api.applyAction(id, { revision, action: { type: 'confirm' } }))
        setToast(tickets ? '已确认选择' : '已确认行程')
      }
    })
  }

  function view(snapshot: Snapshot | null, blockId?: string) {
    setPanel(null)
    setPreview(snapshot)
    setTab('plan')
    if (blockId) jumpTo(blockId)
    else documentArea.current?.scrollTo({ top: 0 })
  }

  function jumpTo(blockId: string) {
    setTab('plan')
    requestAnimationFrame(() => {
      const blocks = documentArea.current?.querySelectorAll<HTMLElement>('[data-travel-block]') || []
      Array.from(blocks)
        .find((block) => block.dataset.travelBlock === blockId)
        ?.scrollIntoView({
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          block: 'start',
        })
    })
  }

  return (
    <main className="workspace" data-tab={tab} data-collapsed={collapsed}>
      <header className="workspace-nav">
        <div className="workspace-brand">
          <Brand compact />
          <Button
            isIconOnly
            radius="full"
            variant="light"
            color="primary"
            className="icon-button"
            type="button"
            onPress={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
          </Button>
        </div>
        <nav aria-label="行程工具">
          <Appearance />
          <a className="button" href={tickets ? '/?mode=' + mode : '/'} aria-label={createLabel}>
            <Plus size={18} />
            <span>{createLabel}</span>
          </a>
          <Button
            variant="light"
            color="primary"
            className="button"
            type="button"
            onPress={() => setPanel('history')}
            isDisabled={!trip.page || pending}
            aria-label="历史版本"
          >
            <History size={18} />
            <span>历史版本</span>
          </Button>
          <Button
            color="primary"
            className="button primary"
            type="button"
            onPress={() => setPanel('share')}
            isDisabled={!!preview}
          >
            <Share2 size={16} />
            分享
          </Button>
        </nav>
      </header>

      <nav className="mobile-tabs" aria-label="工作区">
        <Button
          variant="light"
          color="primary"
          type="button"
          aria-pressed={tab === 'chat'}
          onPress={() => setTab('chat')}
        >
          {outlineOnly ? (
            <>
              <List size={16} />
              目录
            </>
          ) : (
            <>
              <MessageCircle size={16} />
              对话
            </>
          )}
        </Button>
        <Button
          variant="light"
          color="primary"
          type="button"
          aria-pressed={tab === 'plan'}
          onPress={() => setTab('plan')}
        >
          <BookOpen size={16} />
          {tickets ? '班次' : '行程'}
        </Button>
      </nav>
      {(error || failure) && (
        <Notice>
          {error || failure}
          <button
            type="button"
            onClick={() => {
              setError('')
              void refresh()
            }}
          >
            重新加载
          </button>
        </Notice>
      )}
      {toast && (
        <span role="status" className="toast">
          <CircleCheck size={17} />
          {toast}
        </span>
      )}

      <div className="workspace-body">
        <Conversation
          trip={trip}
          page={page}
          tickets={tickets}
          busy={busy}
          pending={pending}
          aiConfigured={config.aiConfigured}
          preview={!!preview}
          onJump={jumpTo}
          onCancel={cancel}
          onSend={send}
          onPlan={() => setTab('plan')}
        />
        <div className="plan-panel">
          {preview && (
            <div className="preview-banner">
              <span>
                预览 V{preview.version.revision}
                {preview.confirmed ? ' · 已确认' : ''}
              </span>
              <Button
                variant="light"
                color="primary"
                className="button"
                type="button"
                onPress={() => view(null)}
                isDisabled={pending}
              >
                <X size={16} />
                回到当前
              </Button>
            </div>
          )}
          <section className="document" aria-label={tickets ? '查票结果' : '旅行方案'} ref={documentArea}>
            {page ? (
              <article>
                <TripHeading
                  key={preview?.version.revision ?? revision}
                  page={page}
                  demo={trip.demo}
                  comparing={!!preview}
                  onCompare={revision > 1 ? () => setPanel('changes') : undefined}
                />
                {!tickets && <TripNavigation page={page} area={documentArea} onJump={jumpTo} />}
                <TravelPage page={page} onAction={preview ? undefined : handleAction} disabled={disabled} />
              </article>
            ) : (
              <Waiting task={task} tickets={tickets} />
            )}
          </section>

          {(page || busy) && (
            <footer className="plan-bar">
              {busy ? (
                <>
                  <span className="plan-state" role="status">
                    <Spinner />
                    {task?.progress || '正在规划'}
                  </span>
                  <Button
                    variant="bordered"
                    color="primary"
                    className="button secondary"
                    type="button"
                    isDisabled={pending}
                    onPress={cancel}
                  >
                    {tickets ? '停止查询' : '停止规划'}
                  </Button>
                </>
              ) : preview ? (
                <>
                  <span className="plan-state">历史版本 · 仅供查看</span>
                  <Button
                    color="primary"
                    className="button primary"
                    type="button"
                    isDisabled={pending}
                    onPress={() => setApproval({ action: 'restore', revision })}
                  >
                    <RotateCcw size={16} />
                    恢复此版本
                  </Button>
                </>
              ) : (
                <>
                  <div className="plan-info">
                    {page && <BudgetShortcut page={page} onJump={jumpTo} />}
                    <span className="plan-state">
                      {pending ? (
                        <>
                          <Spinner />
                          保存中
                        </>
                      ) : (
                        <>
                          <Check size={16} />
                          已保存 · V{revision}
                        </>
                      )}
                    </span>
                  </div>
                  <div className="plan-actions">
                    {!trip.demo && (
                      <Button
                        variant="light"
                        color="primary"
                        className="button adjust"
                        type="button"
                        onPress={() => {
                          setTab('chat')
                          setCollapsed(false)
                        }}
                      >
                        <MessageCircle size={16} />
                        调整
                      </Button>
                    )}
                    {trip.confirmed ? (
                      <span className="confirmed">
                        <CircleCheck size={17} />
                        {tickets ? '已确认选择' : '已确认行程'}
                      </span>
                    ) : (
                      <Button
                        color="primary"
                        type="button"
                        isDisabled={pending}
                        onPress={() => setApproval({ action: 'confirm', revision })}
                        className="button primary"
                      >
                        {tickets ? '确认班次' : '确认行程'}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </footer>
          )}
        </div>
      </div>

      {panel === 'history' && (
        <HistoryDialog api={api} trip={trip} onView={view} onClose={() => setPanel(null)} />
      )}
      {panel === 'changes' && trip.page && (
        <RevisionDialog
          key={revision}
          api={api}
          id={id}
          revision={revision}
          preview={preview}
          page={trip.page}
          confirmed={trip.confirmed}
          onView={view}
          onHistory={() => setPanel('history')}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'share' && <ShareDialog url={trip.url} onClose={() => setPanel(null)} />}
      {approval && (
        <Dialog
          title={
            approval.action === 'restore' ? '恢复此版本？' : tickets ? '确认所选班次？' : '确认这份行程？'
          }
          onClose={() => setApproval(null)}
        >
          <p>
            {approval.action === 'restore'
              ? '将另存为新版本，保留当前行程。'
              : '仅记录选择，不会预订或扣款。请在预订前核对价格与余量。'}
          </p>
          <div className="dialog-actions">
            <Button
              variant="bordered"
              color="primary"
              className="button secondary"
              type="button"
              onPress={() => setApproval(null)}
            >
              取消
            </Button>
            <Button
              color="primary"
              className="button primary"
              type="button"
              onPress={approve}
              isDisabled={disabled}
            >
              {approval.action === 'restore' ? '确定恢复' : '确认选择'}
            </Button>
          </div>
        </Dialog>
      )}
    </main>
  )
}
