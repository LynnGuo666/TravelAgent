import { Button, Textarea } from '@heroui/react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CirclePause,
  List,
  RotateCcw,
} from 'lucide-react'
import type { Page, Trip } from '@travel/domain'
import { Notice, Spinner } from './primitives'
import { readSetting, saveSetting } from './utils'

type ConversationProps = {
  trip: Trip
  tickets: boolean
  page: Page | null
  busy: boolean
  pending: boolean
  preview: boolean
  aiConfigured: boolean
  onJump: (blockId: string) => void
  onCancel: () => void
  onSend: (message: string) => Promise<boolean>
  onPlan: () => void
}

function MessageText({ content, showAll }: { content: string; showAll: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const [long, setLong] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || showAll || expanded) return
    const size = new ResizeObserver(() => {
      if (el.clientHeight) setLong(el.scrollHeight > el.clientHeight + 1)
    })
    size.observe(el)
    return () => size.disconnect()
  }, [showAll, expanded, content])

  return (
    <>
      <p ref={ref} id={id} className={!showAll && !expanded ? 'message-preview' : undefined}>
        {content}
      </p>
      {!showAll && long && (
        <Button
          className="read-more"
          size="sm"
          variant="light"
          color="primary"
          aria-controls={id}
          aria-expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : '展开全文'}
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </Button>
      )}
    </>
  )
}

function Contents({ page, onJump }: { page: Page; onJump: (id: string) => void }) {
  return (
    <ol className="contents">
      {page.blocks.map((block, index) => (
        <li key={block.id}>
          <button type="button" onClick={() => onJump(block.id)}>
            <small>{String(index + 1).padStart(2, '0')}</small>
            <span>{block.title}</span>
            <ChevronRight size={16} />
          </button>
        </li>
      ))}
    </ol>
  )
}

export function Conversation({
  trip,
  tickets,
  page,
  busy,
  pending,
  aiConfigured,
  preview,
  onJump,
  onCancel,
  onSend,
  onPlan,
}: ConversationProps) {
  const key = 'message:' + trip.id
  const [draft, setDraft] = useState(() => readSetting(key) ?? '')
  const [showContents, setShowContents] = useState(false)
  const [history, setHistory] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const task = trip.task
  const title = preview ? '历史版本目录' : trip.demo ? '行程目录' : '与旅笺对话'
  const outlineOnly = trip.demo || preview
  const lastUser = page
    ? trip.messages.reduce((last, message, i) => (message.role === 'user' ? i : last), 0)
    : 0
  const start = history ? 0 : lastUser
  const retry =
    task?.status === 'failed' || task?.status === 'cancelled'
      ? trip.messages
          .slice()
          .reverse()
          .find((message) => message.role === 'user')?.content
      : null
  const fallbackReply =
    task?.reply &&
    !trip.messages.some((message) => message.role === 'assistant' && message.content === task.reply)
      ? task.reply
      : null

  useEffect(() => {
    saveSetting(key, draft || null)
  }, [draft, key])
  useEffect(() => {
    if (!showContents && !outlineOnly && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [trip.messages.length, task?.progress, task?.status, showContents, outlineOnly])

  async function submit(message: string) {
    if (!message.trim() || busy || pending || preview || trip.demo || !aiConfigured) return
    setShowContents(false)
    if (await onSend(message.trim())) setDraft('')
  }

  return (
    <aside className="conversation" aria-label={title}>
      <div className="conversation-title">
        <h2>{title}</h2>
        {page && !outlineOnly && (
          <Button
            variant="light"
            color="primary"
            type="button"
            className="button"
            onPress={() => setShowContents((value) => !value)}
            aria-expanded={showContents}
          >
            {showContents ? <ChevronUp size={16} /> : <List size={16} />}目录
          </Button>
        )}
      </div>
      {page && (outlineOnly || showContents) ? (
        <div className="conversation-scroll">
          {trip.demo && !preview && (
            <>
              <div className="sample-art" aria-hidden="true" />
              <p className="intro">试试换一家住处，看预算如何变化。</p>
            </>
          )}
          <Contents page={page} onJump={onJump} />
        </div>
      ) : (
        <div className="conversation-scroll" ref={log}>
          {lastUser > 0 && (
            <Button
              size="sm"
              variant="flat"
              color="primary"
              radius="full"
              className="chat-history"
              aria-expanded={history}
              onPress={() => {
                setHistory(!history)
                log.current?.scrollTo({ top: 0 })
              }}
            >
              {history ? '只看最近对话' : '之前的 ' + lastUser + ' 条消息'}
              {history ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </Button>
          )}
          <div className="messages" role="log" aria-label="对话记录">
            {trip.messages.slice(start).map((message, index) => (
              <div key={message.createdAt + ':' + (start + index)} className={'speech ' + message.role}>
                {message.role === 'assistant' && (
                  <div className="speaker">
                    <img src="/mark.svg" width="22" height="22" alt="" />
                    旅笺
                  </div>
                )}
                <MessageText
                  content={message.content}
                  showAll={
                    !page || (task?.status === 'needs_input' && index + start === trip.messages.length - 1)
                  }
                />
              </div>
            ))}
            {fallbackReply && (
              <div className="speech assistant">
                <p>{fallbackReply}</p>
              </div>
            )}
          </div>
          {busy && (
            <div className="progress-note" role="status">
              <Spinner />
              {task?.progress || '正在规划'}
            </div>
          )}
          {task?.status === 'failed' && <Notice>{task.error || '这次请求没有完成。'}</Notice>}
          {task?.status === 'cancelled' && (
            <p className="progress-note">{tickets ? '查询已停止。' : '已停止本次规划。'}</p>
          )}
          {retry && !draft && aiConfigured && (
            <Button
              variant="bordered"
              color="primary"
              className="button secondary retry-send"
              type="button"
              isDisabled={pending}
              onPress={() => void submit(retry)}
            >
              <RotateCcw size={15} />
              {tickets ? '重新查询' : '重新规划'}
            </Button>
          )}
          {page && !busy && (
            <Button
              variant="bordered"
              color="primary"
              className="button secondary view-plan"
              type="button"
              onPress={onPlan}
            >
              <BookOpen size={16} />
              {tickets ? '查看班次' : '查看行程'}
            </Button>
          )}
        </div>
      )}
      <div className="conversation-bottom">
        {outlineOnly ? (
          trip.demo && (
            <a className="button primary" href="/">
              规划我的旅行 <ChevronRight size={16} />
            </a>
          )
        ) : !aiConfigured && !busy ? (
          <p className="intro">当前服务未配置 AI，暂时无法继续对话。</p>
        ) : (
          <form
            className="follow-up"
            onSubmit={(event) => {
              event.preventDefault()
              void submit(draft)
            }}
          >
            <Textarea
              variant="flat"
              minRows={2}
              maxRows={6}
              classNames={{ inputWrapper: 'plain-editor' }}
              aria-label="给旅笺发消息"
              placeholder={
                task?.status === 'needs_input'
                  ? '补充你的想法…'
                  : tickets
                    ? '换个时间，或指定席别、舱位…'
                    : '想怎么调整？'
              }
              value={draft}
              maxLength={8000}
              isDisabled={pending}
              onValueChange={setDraft}
              onKeyDown={(event) => {
                if (
                  !event.nativeEvent.isComposing &&
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !matchMedia('(pointer: coarse)').matches
                ) {
                  event.preventDefault()
                  void submit(draft)
                }
              }}
            />
            <div className="send-bar">
              {busy && <small>完成后可继续发送</small>}
              {busy ? (
                <Button
                  variant="bordered"
                  color="primary"
                  className="button secondary"
                  type="button"
                  isDisabled={pending}
                  onPress={onCancel}
                >
                  <CirclePause size={16} />
                  停止
                </Button>
              ) : (
                <Button
                  isIconOnly
                  radius="full"
                  color="primary"
                  className="button primary"
                  type="submit"
                  isDisabled={pending || !draft.trim()}
                  aria-label="发送消息"
                >
                  <ArrowUp size={19} />
                </Button>
              )}
            </div>
          </form>
        )}
      </div>
    </aside>
  )
}
