import { useEffect, useRef, useState } from 'react'
import { ArrowUp, BookOpen, ChevronRight, ChevronUp, CirclePause, List, RotateCcw } from 'lucide-react'
import type { Page, Trip } from '@travel/domain'
import { Notice, Spinner } from './primitives'
import { readSetting, saveSetting } from './utils'

type ConversationProps = {
  trip: Trip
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
  const log = useRef<HTMLDivElement>(null)
  const task = trip.task
  const title = preview ? '历史版本目录' : trip.demo ? '行程目录' : '与旅笺对话'
  const outlineOnly = trip.demo || preview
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
          <button
            type="button"
            className="button"
            onClick={() => setShowContents((value) => !value)}
            aria-expanded={showContents}
          >
            {showContents ? <ChevronUp size={16} /> : <List size={16} />}目录
          </button>
        )}
      </div>
      {page && (outlineOnly || showContents) ? (
        <div className="conversation-scroll">
          {trip.demo && !preview && (
            <>
              <div className="sample-art" aria-hidden="true" />
              <p className="intro">
                试着换一家住处，看看预算如何变化。旅笺会自动保存每次选择，你也可以恢复历史版本。
              </p>
            </>
          )}
          <Contents page={page} onJump={onJump} />
        </div>
      ) : (
        <div className="conversation-scroll" ref={log}>
          <div className="messages" role="log" aria-label="对话记录">
            {trip.messages.map((message, index) => (
              <div key={index} className={'speech ' + message.role}>
                {message.role === 'assistant' && (
                  <div className="speaker">
                    <img src="/mark.svg" width="22" height="22" alt="" />
                    旅笺
                  </div>
                )}
                <p>{message.content}</p>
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
          {task?.status === 'failed' && <Notice>{task.error || '这次规划没有完成。'}</Notice>}
          {task?.status === 'cancelled' && <p className="progress-note">已停止本次规划。</p>}
          {retry && !draft && aiConfigured && (
            <button
              className="button secondary retry-send"
              type="button"
              disabled={pending}
              onClick={() => void submit(retry)}
            >
              <RotateCcw size={15} />
              重新规划
            </button>
          )}
          {page && !busy && (
            <button className="button secondary view-plan" type="button" onClick={onPlan}>
              <BookOpen size={16} />
              查看行程
            </button>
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
            <textarea
              aria-label="给旅笺发消息"
              placeholder={task?.status === 'needs_input' ? '补充你的想法…' : '想怎么调整？告诉旅笺…'}
              value={draft}
              maxLength={8000}
              disabled={pending}
              onChange={(event) => setDraft(event.target.value)}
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
              <small>{busy ? '规划完成后可继续发送' : '仅调整计划，不会下单'}</small>
              {busy ? (
                <button className="button secondary" type="button" disabled={pending} onClick={onCancel}>
                  <CirclePause size={16} />
                  停止
                </button>
              ) : (
                <button
                  className="button primary"
                  type="submit"
                  disabled={pending || !draft.trim()}
                  aria-label="发送消息"
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </aside>
  )
}
