import { createHash } from 'node:crypto'

export type FeishuEvent = {
  app_id?: string
  tenant_key?: string
  sender?: { sender_type?: string; tenant_key?: string; sender_id?: { open_id?: string } }
  message?: {
    message_type?: string
    message_id?: string
    content?: string
    chat_type?: string
    chat_id?: string
  }
}

export type Incoming = {
  id: string
  actor: string
  replyTo: string
  command: 'new' | 'continue' | 'help' | 'status' | 'cancel'
  text: string
}

function digest(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/** Only call from the authenticated Feishu long connection. No public webhook. */
export function parseFeishu(
  appId: string, event: FeishuEvent, allowedOpenIds: ReadonlySet<string> = new Set(),
): Incoming | null {
  const { sender, message } = event
  if (event.app_id && event.app_id !== appId) return null
  if (sender?.sender_type !== 'user' || message?.message_type !== 'text' || message.chat_type !== 'p2p') return null
  const openId = sender.sender_id?.open_id
  const tenant = sender.tenant_key || event.tenant_key
  if (!appId || !openId || !tenant || !message.message_id || !message.chat_id || !message.content) return null
  if (allowedOpenIds.size > 0 && !allowedOpenIds.has(openId)) return null

  let text: unknown
  try {
    text = JSON.parse(message.content).text
  } catch {
    return null
  }
  if (typeof text !== 'string' || !text.trim()) return null

  // Neither display names nor user-supplied paths, task IDs or keys route a reply.
  const actor = 'fs_' + digest(appId, tenant, openId, message.chat_id).slice(0, 40)
  const id = digest(actor, message.message_id)
  const input = text.trim()
  let command: Incoming['command'] = 'continue'
  const fresh = input.match(/^(?:\/new|新行程)(?:[\s：:]+([\s\S]*))?$/i)
  if (fresh) command = fresh[1]?.trim() ? 'new' : 'help'
  else if (/^(?:\/help|帮助)$/i.test(input)) command = 'help'
  else if (/^(?:\/status|进度)$/i.test(input)) command = 'status'
  else if (/^(?:\/cancel|取消任务)$/i.test(input)) command = 'cancel'

  return { id, actor, replyTo: message.message_id, command, text: fresh ? (fresh[1]?.trim() ?? '') : input }
}
