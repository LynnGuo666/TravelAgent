import { createHmac, timingSafeEqual } from 'node:crypto'

export type TerminalNotice = {
  id: string
  taskId: string
  tripId: string
  status: 'completed' | 'needs_input' | 'failed' | 'cancelled'
  updatedAt: string
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,256}$/.test(id)

// Rebuild the wire object explicitly. An internal queue row may also carry private fields.
function publicNotice(value: unknown): TerminalNotice | undefined {
  if (!value || typeof value !== 'object') return
  const { id, taskId, tripId, status, updatedAt } = value as Record<string, unknown>
  if (!validId(id) || !validId(taskId) || !validId(tripId)) return
  if (status !== 'completed' && status !== 'needs_input' && status !== 'failed' && status !== 'cancelled')
    return
  if (
    typeof updatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt) ||
    !Number.isFinite(Date.parse(updatedAt))
  )
    return
  return { id, taskId, tripId, status, updatedAt }
}

function sign(secret: string, timestamp: string, body: Uint8Array | string) {
  return createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(body)
    .digest()
}

/** Authenticate original request bytes before parsing. Deduplicate accepted notices by id. */
export function verifyWebhook(
  rawBody: Uint8Array,
  headers: Headers,
  secret: string,
): TerminalNotice | undefined {
  const timestamp = headers.get('X-Travel-Timestamp')
  const signature = headers.get('X-Travel-Signature')
  if (
    !secret.trim() ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
    !signature ||
    !/^v1=[a-f0-9]{64}$/.test(signature)
  )
    return
  const received = Buffer.from(signature.slice(3), 'hex')
  if (!timingSafeEqual(sign(secret, timestamp, rawBody), received)) return
  try {
    return publicNotice(JSON.parse(Buffer.from(rawBody).toString('utf8')))
  } catch {
    return
  }
}

/** One attempt to the operator's fixed callback. Queue leases and retries belong to the caller. */
export function createWebhook(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl = fetch,
): undefined | ((notice: TerminalNotice, signal: AbortSignal) => Promise<void>) {
  const address = env.TRAVEL_WEBHOOK_URL?.trim()
  const secret = env.TRAVEL_WEBHOOK_SECRET
  if (!address && !secret?.trim()) return
  if (!address || !secret?.trim()) {
    throw new Error('请同时配置 TRAVEL_WEBHOOK_URL 与 TRAVEL_WEBHOOK_SECRET。')
  }
  const url = URL.parse(address)
  const loopback =
    url && (['localhost', '[::1]'].includes(url.hostname) || /^127(?:\.\d+){3}$/.test(url.hostname))
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))
  ) {
    throw new Error('回调地址需要使用 HTTPS 或本机回环 HTTP，不可包含凭据、查询参数或片段。')
  }
  return async (notice, signal) => {
    const payload = publicNotice(notice)
    if (!payload) throw new Error('回调事件格式无效。')
    const body = JSON.stringify(payload)
    const timestamp = String(Math.floor(Date.now() / 1000))
    const deadline = AbortSignal.timeout(8000)
    const requestSignal = AbortSignal.any([signal, deadline])
    let response: Response
    try {
      requestSignal.throwIfAborted()
      response = await fetchImpl(url.href, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        signal: requestSignal,
        headers: {
          'Content-Type': 'application/json',
          'X-Travel-Timestamp': timestamp,
          'X-Travel-Signature': 'v1=' + sign(secret, timestamp, body).toString('hex'),
        },
        body,
      })
      void response.body?.cancel().catch(() => {})
      requestSignal.throwIfAborted()
    } catch {
      // Transport errors and abort reasons can contain credentials, URLs or private data.
      if (signal.aborted) throw new Error('回调已取消。')
      if (deadline.aborted) throw new Error('回调超时。')
      throw new Error('回调请求失败。')
    }
    if (!response.ok) throw new Error(`回调失败（HTTP ${response.status}）。`)
  }
}
