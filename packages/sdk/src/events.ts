import type { TaskEvent } from '@travel/domain'

// A fetch stream works with Bearer headers in browsers and Node. EventSource
// cannot attach those headers, so keep credentials out of the request URL.
export async function* readTaskEvents(stream: ReadableStream<Uint8Array>): AsyncGenerator<TaskEvent> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let fields: string[] = []
  let size = 0
  let ended = false

  try {
    while (!ended) {
      const { done, value } = await reader.read()
      ended = done
      text += decoder.decode(value, { stream: !done })
      let pos = 0
      for (let i = 0; i < text.length; i++) {
        const end = text[i]
        if (end !== '\n' && end !== '\r') continue
        if (end === '\r' && i + 1 === text.length && !done) break
        const line = text.slice(pos, i)
        if (end === '\r' && text[i + 1] === '\n') i++
        pos = i + 1
        if (line === '') {
          if (fields.length) {
            let parsed: TaskEvent
            try {
              parsed = JSON.parse(fields.join('\n'))
            } catch {
              throw new Error('旅行任务事件格式无效')
            }
            if (!parsed || !Number.isSafeInteger(parsed.seq) || !parsed.task?.id || !parsed.task.status) {
              throw new Error('旅行任务事件缺少序号或任务状态')
            }
            yield parsed
          }
          fields = []
          size = 0
        } else if (line === 'data' || line.startsWith('data:')) {
          fields.push(line.slice(5).replace(/^ /, ''))
          size += line.length
        }
        if (size > 1_048_576) throw new Error('旅行任务事件过大')
      }
      text = text.slice(pos)
      if (text.length > 1_048_576) throw new Error('旅行任务事件行过大')
    }
  } finally {
    // Consumers generally break after the terminal event.
    if (!ended) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
