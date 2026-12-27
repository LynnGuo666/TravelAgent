import { useCallback, useEffect, useRef, useState } from 'react'
import { isTerminal, TravelApiError, type TravelClient, type Trip } from '@travel/sdk'
import { errorMessage } from './client'

/** Keep the published page visible while a follow-up runs. A revision can also
 * change from another device, outside the lifetime of any single event stream. */
export function useTrip(id: string, api: TravelClient) {
  const [trip, setTrip] = useState<Trip>()
  const [failure, setFailure] = useState('')
  const fetchRef = useRef<AbortController | null>(null)
  const current = useRef<Trip | null>(null)

  const publish = useCallback((next: Trip) => {
    fetchRef.current?.abort()
    current.current = next
    setTrip(next)
    setFailure('')
  }, [])

  const refresh = useCallback(async () => {
    fetchRef.current?.abort()
    const controller = new AbortController()
    fetchRef.current = controller
    try {
      const next = await api.getTrip(id, { signal: controller.signal })
      if (controller.signal.aborted) return
      const last = current.current
      if (last && next.revision < last.revision) return
      // A published revision is immutable. Keeping its reference preserves the
      // user's map position, even when an update rerenders the conversations.
      if (last && next.revision === last.revision) next.page = last.page
      publish(next)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof TravelApiError && [401, 403, 404].includes(error.status)) {
        current.current = null
        setTrip(undefined)
      }
      setFailure(errorMessage(error))
    } finally {
      if (fetchRef.current === controller) fetchRef.current = null
    }
  }, [api, id, publish])

  const taskId = trip?.task && !isTerminal(trip.task.status) ? trip.task.id : null

  useEffect(() => {
    void refresh()
    return () => fetchRef.current?.abort()
  }, [refresh])

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && !fetchRef.current) void refresh()
    }
    const timer = setInterval(check, taskId ? 9000 : 20000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [refresh, taskId])

  useEffect(() => {
    if (!taskId) return
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const { task } of api.taskEvents(taskId, { signal: controller.signal })) {
          if (controller.signal.aborted) return
          const last = current.current
          if (!last?.task || last.task.id !== taskId || isTerminal(last.task.status)) return
          if (isTerminal(task.status)) {
            // The page and messages must come from the committed trip, not the event.
            await refresh()
            return
          }
          if (task.updatedAt >= last.task.updatedAt) {
            const next = { ...last, task }
            current.current = next
            setTrip(next)
          }
        }
      } catch {
        // Some reverse proxies buffer or close SSE. Scheduled reads still work.
        if (!controller.signal.aborted) await refresh()
      }
    })()
    return () => controller.abort()
  }, [taskId, api, refresh])

  return { trip, refresh, publish, failure, busy: Boolean(taskId) }
}
