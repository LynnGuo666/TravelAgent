import { describe, expect, it } from 'vitest'
import { TravelClient, TravelApiError } from '../src/index.js'

const baseUrl = 'https://example.invalid/travel/'
const service = { baseUrl, apiKey: 'test-only', userId: 'reader' }

function recorder() {
  const requests: Request[] = []
  const fetchImpl: typeof fetch = async (url, init) => {
    requests.push(new Request(url, init))
    return Response.json({})
  }
  return { requests, fetchImpl }
}

describe('TravelClient', () => {
  it('sends JSON with a fixed identity and request-level deduplication', async () => {
    const { requests, fetchImpl } = recorder()
    const api = new TravelClient({ ...service, fetchImpl })
    const input = { message: '去南京', preferences: { pace: 'slow' } }
    await api.createTask(input, { idempotencyKey: 'idempotent-1' })
    await api.getTask('a b')
    await api.cancelTask('a b')
    await api.listTrips()
    await api.getTrip('one')
    await api.sendMessage('one', { revision: 2, message: '第二天休息' }, { idempotencyKey: 'idempotent-2' })
    await api.applyAction('one', { revision: 3, action: { type: 'confirm' } })
    await api.listVersions('one')
    await api.getVersion('one', 2)
    await api.restoreVersion('one', { revision: 4, targetRevision: 2 })
    await api.getPreferences()
    await api.setPreferences({ seat: 'window' })
    expect(requests.map(r => r.method + ' ' + new URL(r.url).pathname)).toEqual([
      'POST /travel/v1/tasks', 'GET /travel/v1/tasks/a%20b', 'POST /travel/v1/tasks/a%20b/cancel',
      'GET /travel/v1/trips', 'GET /travel/v1/trips/one', 'POST /travel/v1/trips/one/messages',
      'POST /travel/v1/trips/one/actions', 'GET /travel/v1/trips/one/versions',
      'GET /travel/v1/trips/one/versions/2', 'POST /travel/v1/trips/one/restore',
      'GET /travel/v1/preferences', 'PUT /travel/v1/preferences',
    ])
    for (const [i, request] of requests.entries()) {
      expect(request.headers.get('authorization')).toBe('Bearer test-only')
      expect(request.headers.get('x-travel-user')).toBe('reader')
      expect(request.headers.get('idempotency-key')).toBe(i === 0 ? 'idempotent-1' : i === 5 ? 'idempotent-2' : null)
      expect(request.credentials).toBe('omit')
      expect(request.redirect).toBe('error')
      expect(request.referrerPolicy).toBe('no-referrer')
    }
    expect(await requests[0].json()).toEqual(input)
    expect(await requests[5].json()).toEqual({ revision: 2, message: '第二天休息' })
    expect(await requests[11].json()).toEqual({ preferences: { seat: 'window' } })
  })

  it('uses browser sessions and private trip credentials separately', async () => {
    const { requests, fetchImpl } = recorder()
    const web = new TravelClient({ baseUrl, fetchImpl })
    await web.getConfig()
    await web.createSession('key')
    const share = new TravelClient({ baseUrl, fetchImpl, tripToken: 'single-trip' })
    await share.getTrip('one')
    expect(requests[0].url).toBe(baseUrl + 'v1/config')
    expect(requests[0].credentials).toBe('same-origin')
    expect(await requests[1].json()).toEqual({ key: 'key' })
    expect(requests[2].headers.get('x-trip-token')).toBe('single-trip')
    expect(requests[2].credentials).toBe('omit')
    expect(requests[2].url).not.toContain('single-trip')
    expect(() => new TravelClient({ ...service, tripToken: 'single-trip' })).toThrow()
    expect(() => new TravelClient({ baseUrl, userId: 'invalid' })).toThrow()
    expect(() => new TravelClient({ baseUrl: 'https://token@example.invalid' })).toThrow()
    expect(() => new TravelClient({ baseUrl: baseUrl + '?k=secret' })).toThrow()
    expect(() => share.getTrip('..')).toThrow()
  })

  it('preserves HTTP error codes and avoids rendering upstream HTML', async () => {
    const api = new TravelClient({ baseUrl, fetchImpl: async () => Response.json(
      { error: { code: 'conflict', message: '版本过期' } }, { status: 409 },
    ) })
    await expect(api.getTask('one')).rejects.toMatchObject({ status: 409, code: 'conflict', message: '版本过期' })
    const unavailable = new TravelClient({
      baseUrl, fetchImpl: async () => new Response('<html>private data</html>', { status: 502 }),
    })
    await expect(unavailable.getTask('one')).rejects.toThrow(TravelApiError)
    await expect(unavailable.getTask('one')).rejects.not.toThrow(/private data/)
  })

  it('resumes an SSE stream at the supplied cursor and closes on terminal status', async () => {
    const event = (seq: number, status: string) => [
      ': heartbeat', 'event: task', 'id: ' + seq,
      'data: {"seq":' + seq + ',', 'data: "task":{"id":"t","progress":"查票","status":"' + status + '"}}', '', '',
    ].join('\r\n')
    const text = event(2, 'running') + event(3, 'running') + event(3, 'running') + event(4, 'needs_input')
    let cancelled = false
    const api = new TravelClient({
      ...service, fetchImpl: async (url, init) => {
        expect(url).toBe(baseUrl + 'v1/tasks/t/events')
        expect(new Headers(init?.headers).get('last-event-id')).toBe('2')
        const bytes = new TextEncoder().encode(text)
        return new Response(new ReadableStream({
          start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)) },
          cancel() { cancelled = true },
        }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
      },
    })
    const events = []
    for await (const e of api.taskEvents('t', { after: 2 })) events.push(e)
    expect(events.map(e => e.seq)).toEqual([3, 4])
    expect(events[1].task.progress).toBe('查票')
    expect(cancelled).toBe(true)
  })

  it('rejects mismatched task IDs and non-SSE responses', async () => {
    const badEvent = new TravelClient({
      baseUrl, fetchImpl: async () => new Response('data: {"seq":1,"task":{"id":"other","status":"running"}}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } }),
    })
    await expect(badEvent.taskEvents('one').next()).rejects.toThrow('其他任务')
    const notEvents = new TravelClient({ baseUrl, fetchImpl: async () => Response.json({}) })
    await expect(notEvents.taskEvents('one').next()).rejects.toThrow(TravelApiError)
  })
})
