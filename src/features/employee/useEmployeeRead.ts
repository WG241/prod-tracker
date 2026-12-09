import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { WorkspaceReadContext } from '../auth/workspace-read-cache.ts'
import type { ReadClock } from './contracts.ts'

class ReadFailure extends Error {}

export const EMPLOYEE_READ_TIMEOUT_MS = 20_000

export function nextReadDelay({ asOf, nextChangeAt }: ReadClock) {
  const delay = Date.parse(nextChangeAt) - Date.parse(asOf)
  return Number.isFinite(delay) ? Math.max(1000, delay + 20) : null
}

/** Bounded fetch init so a stalled HTTP body reaches Retry instead of loading forever. */
export function employeeReadInit(signal: AbortSignal, timeoutMs = EMPLOYEE_READ_TIMEOUT_MS): RequestInit {
  return {
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    credentials: 'same-origin',
    cache: 'no-store',
  }
}

type ReadResult<T> = { url: string | null; data: T | null; boundaryAt: number | null; loading: boolean; error: string; stale: boolean }

export function useEmployeeRead<T extends ReadClock>(url: string | null, onSessionInvalid: () => void, missingMessage?: string) {
  const cache = useContext(WorkspaceReadContext)
  const [initialUrl] = useState(url)
  const mayReuse = useRef(true)
  const [result, setResult] = useState<ReadResult<T>>(() => {
    const saved = url ? cache?.get<T>(url) : undefined
    return { url, data: saved?.data ?? null, boundaryAt: saved?.boundaryAt ?? null, loading: !saved, error: '', stale: false }
  })
  const [revision, setRevision] = useState(0)
  const sequence = useRef(0)
  const invalid = useRef(onSessionInvalid)
  useEffect(() => { invalid.current = onSessionInvalid }, [onSessionInvalid])
  useEffect(() => {
    const version = ++sequence.current
    if (url !== initialUrl || revision !== 0) mayReuse.current = false
    if (!url) return
    const controller = new AbortController()
    void (async () => {
      await Promise.resolve()
      if (controller.signal.aborted) return
      const saved = mayReuse.current ? cache?.get<T>(url) : undefined
      if (saved) {
        setResult((current) => current.url === url && current.data === saved.data && !current.loading && !current.stale ? current
          : { url, data: saved.data, boundaryAt: saved.boundaryAt, loading: false, error: '', stale: false })
        return
      }
      const generation = cache?.generation ?? 0
      cache?.forget(url)
      setResult((old) => {
        const sameUrl = old.url === url
        return { url, data: sameUrl ? old.data : null, boundaryAt: sameUrl ? old.boundaryAt : null, loading: true, error: '', stale: sameUrl && !!old.data }
      })
      try {
        const response = await fetch(url, employeeReadInit(controller.signal))
        if (controller.signal.aborted || sequence.current !== version) return
        if (response.status === 401 || response.status === 403) {
          setResult({ url, data: null, boundaryAt: null, loading: false, error: '', stale: false })
          invalid.current()
          return
        }
        if (response.status === 404 && missingMessage) {
          setResult({ url, data: null, boundaryAt: null, loading: false, error: missingMessage, stale: false })
          return
        }
        if (!response.ok) throw new ReadFailure(response.status === 404 ? 'This task is not available.' : 'The service is unavailable. Please try again.')
        const data = await response.json() as T
        if (controller.signal.aborted || sequence.current !== version) return
        const delay = nextReadDelay(data)
        const boundaryAt = delay === null ? null : performance.now() + delay
        cache?.save(url, data, boundaryAt, generation)
        setResult({ url, data, boundaryAt, loading: false, error: '', stale: false })
      } catch (error) {
        const aborted = error instanceof DOMException && error.name === 'AbortError'
        if (!aborted && sequence.current === version) setResult((old) => ({ ...old, loading: false, stale: !!old.data, error: error instanceof ReadFailure ? error.message : 'The service is unavailable. Please try again.' }))
      }
    })()
    return () => controller.abort()
  }, [url, revision, missingMessage, cache, initialUrl])
  const data = result.url === url ? result.data : null
  const boundaryAt = result.url === url ? result.boundaryAt : null
  useEffect(() => {
    if (!data || !url || boundaryAt === null) return
    let timer: number
    const schedule = () => {
      const remaining = boundaryAt - performance.now()
      if (remaining <= 0) { setRevision((r) => r + 1); return }
      timer = window.setTimeout(schedule, Math.min(remaining, 2147483647))
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [data, url, boundaryAt])
  const retry = useCallback(() => setRevision((r) => r + 1), [])
  return { data, loading: result.url !== url || result.loading, error: result.url === url ? result.error : '', stale: result.url === url && result.stale, retry }
}
