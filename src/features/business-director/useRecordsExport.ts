import { useLayoutEffect, useRef, useState } from 'react'
import type { Selection } from '../employee/contracts.ts'
import { employeeReadInit } from '../employee/useEmployeeRead.ts'
import { recordsFilename } from './records-contracts.ts'

export function useRecordsExport({ key, url, viewTag, selection, enabled, onSessionInvalid, filename, messages: customMessages }: {
  key: string; url: string; viewTag: string | null; selection?: Selection | null; enabled: boolean; onSessionInvalid: () => void
  filename?: string; messages?: Record<number, string>
}) {
  const generation = useRef(0), active = useRef<AbortController | null>(null), urls = useRef(new Set<string>())
  const [state, setState] = useState({ key: '', busy: false, message: '', failed: false, needsRefresh: false, event: 0 })
  const event = useRef(0)
  useLayoutEffect(() => {
    const pending = active, downloads = urls.current, epoch = generation
    generation.current++
    return () => {
      epoch.current++
      pending.current?.abort()
      pending.current = null
      for (const value of downloads) URL.revokeObjectURL(value)
      downloads.clear()
    }
  }, [key])
  async function download() {
    if (!enabled || !viewTag || (!selection && !filename) || active.current) return
    const version = generation.current, controller = new AbortController(), operation = ++event.current
    active.current = controller
    setState({ key, busy: true, message: '', failed: false, needsRefresh: false, event: operation })
    const current = () => !controller.signal.aborted && generation.current === version
    try {
      const response = await fetch(url, { ...employeeReadInit(controller.signal), headers: { 'If-Match': viewTag } })
      if (!current()) return
      if (response.status === 401 || response.status === 403) { onSessionInvalid(); return }
      if (!response.ok) {
        const messages: Record<number, string> = customMessages ?? {
          409: 'This selection is incomplete. Refresh the table or choose a complete frozen period.',
          412: 'These records have changed. Refresh the table before exporting again.',
          422: 'This export exceeds 10,000 rows or 10 MiB. Choose a smaller period or narrower filters.',
          428: 'Refresh the table before exporting these records.',
        }
        if (current()) setState({ key, busy: false, message: messages[response.status] ?? 'The download is unavailable. Please try again.', failed: true,
          needsRefresh: [409, 412, 428].includes(response.status), event: operation })
        return
      }
      const blob = await response.blob()
      if (!current()) return
      const objectUrl = URL.createObjectURL(blob)
      urls.current.add(objectUrl)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = filename ?? recordsFilename(selection!)
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => { URL.revokeObjectURL(objectUrl); urls.current.delete(objectUrl) }, 0)
      setState({ key, busy: false, message: 'CSV download ready.', failed: false, needsRefresh: false, event: operation })
    } catch {
      if (current()) setState({ key, busy: false, message: 'The download is unavailable. Please try again.', failed: true, needsRefresh: false, event: operation })
    } finally {
      if (active.current === controller) active.current = null
    }
  }
  return { ...(state.key === key ? state : { busy: false, message: '', failed: false, needsRefresh: false, event: 0 }), download }
}
