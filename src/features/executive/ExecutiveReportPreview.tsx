import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Pagination } from '../employee/Pagination.tsx'
import { employeeReadInit, useEmployeeRead } from '../employee/useEmployeeRead.ts'
import type { ExecutiveMonthlyReport as MonthlyReport, ExecutivePrintReport as PrintData } from './reports-contracts.ts'
import { executiveReportFilename as reportFilename } from './reports-contracts.ts'
import { ExecutiveReportContent } from './ExecutiveReportContent.tsx'
import { ExecutivePrintableReport } from './ExecutivePrintableReport.tsx'
import { UnitFeedback } from '../business-director/UnitFeedback.tsx'
import { useUnitForeground } from '../business-director/unit-hooks.ts'
import { useRecordsExport } from '../business-director/useRecordsExport.ts'
import { reportOutputMessages } from './report-output.ts'

export function ExecutiveReportPreview({ month, page, printFocus, onPage, onClose, onSessionInvalid, openerRef, headingRef }: {
  month: string; page: number; printFocus: boolean; onPage: (page: number) => void; onClose: () => void; onSessionInvalid: () => void
  openerRef: RefObject<HTMLElement | null>; headingRef: RefObject<HTMLElement | null>
}) {
  const base = `/api/executive/reports/${month}`, url = `${base}?page=${page}`
  const read = useEmployeeRead<MonthlyReport>(url, onSessionInvalid), data = read.data
  const title = useRef<HTMLHeadingElement>(null), printButton = useRef<HTMLButtonElement>(null), firstFocus = useRef<HTMLElement>(null)
  const [state, setState] = useState({ key: '', payload: null as PrintData | null, busy: false, message: '', needsRefresh: false })
  const active = useRef<AbortController | null>(null), generation = useRef(0)
  const eligible = !!data?.complete && !!data.viewTag && !read.loading && !read.stale
  const key = `${url}:${data?.asOf}:${data?.viewTag}:${eligible}`
  const printData = state.key === key ? state.payload : null, printing = state.key === key && state.busy
  const message = state.key === key ? state.message : '', needsRefresh = state.key === key && state.needsRefresh
  const refresh = read.retry, focusPrint = useRef(printFocus)
  const retry = useCallback(() => { if (!printData && !active.current) refresh() }, [printData, refresh])
  useUnitForeground(retry)
  const download = useRecordsExport({ key, url: `${base}/export.csv`, viewTag: data?.viewTag ?? null, filename: reportFilename(month), enabled: eligible && !!data?.capabilities.csv && !printData,
    messages: reportOutputMessages, onSessionInvalid })
  useLayoutEffect(() => {
    const pending = active, epoch = generation
    generation.current++; active.current?.abort(); active.current = null
    return () => { epoch.current++; pending.current?.abort() }
  }, [key])
  useEffect(() => { if (focusPrint.current && eligible && !printData) { printButton.current?.focus(); focusPrint.current = false } }, [eligible, printData])
  async function print() {
    if (!eligible || !data?.capabilities.print || !data.viewTag || active.current) return
    const controller = new AbortController(), version = generation.current
    active.current = controller; setState({ key, payload: null, busy: true, message: '', needsRefresh: false })
    const current = () => !controller.signal.aborted && version === generation.current
    try {
      const response = await fetch(`${base}/print`, { ...employeeReadInit(controller.signal), headers: { 'If-Match': data.viewTag } })
      if (!current()) return
      if (response.status === 401 || response.status === 403) { onSessionInvalid(); return }
      if (!response.ok) { setState({ key, payload: null, busy: false, message: reportOutputMessages[response.status] ?? 'The print view is unavailable. Please try again.', needsRefresh: [409, 412, 428].includes(response.status) }); return }
      const payload = await response.json() as PrintData
      if (!current()) return
      if (payload?.month !== month || payload.viewTag !== data.viewTag || !payload.complete || !Array.isArray(payload.businesses)) throw new Error('INVALID_REPORT')
      setState({ key, payload, busy: false, message: '', needsRefresh: false })
    } catch { if (current()) setState({ key, payload: null, busy: false, message: 'The print view is unavailable. Please try again.', needsRefresh: false }) }
    finally { if (active.current === controller) active.current = null }
  }
  const finishPrint = (failed?: boolean) => { focusPrint.current = true; setState({ key, payload: null, busy: false, needsRefresh: false, message: failed ? 'The print dialog could not open. Please try again.' : 'Print dialog opened. Use its controls to save as PDF.' }) }
  return <>
    <Dialog open={!printData} title="Report preview" size="wide" onClose={onClose} returnFocusRef={openerRef} fallbackFocusRef={headingRef} initialFocusRef={firstFocus}
      footer={<><Button onClick={onClose}>Close</Button><Button disabled={!eligible || !data?.capabilities.csv || needsRefresh || download.needsRefresh} busy={download.busy} onClick={() => void download.download()}>Export CSV</Button>
        <Button ref={(button) => { printButton.current = button; if (focusPrint.current) firstFocus.current = button }} disabled={!eligible || !data?.capabilities.print || needsRefresh} busy={printing} onClick={() => void print()}>Print / save PDF</Button></>}>
      <h3 className="sr-only" ref={title} tabIndex={-1}>{month} report</h3>
      <UnitFeedback read={read} id={url} focusRef={title} label="monthly report" />
      {read.loading && !data && <p>Loading monthly report…</p>}
      {data && <><ExecutiveReportContent report={data} businesses={data.businesses.items} />{!data.complete && <Button disabled={read.loading} onClick={read.retry}>Refresh report</Button>}<Pagination value={data.businesses} label="business" onPage={(next) => { title.current?.focus(); onPage(next) }} /></>}
      {data?.complete && (!data.capabilities.csv || !data.capabilities.print) && <p className="employee-banner employee-amber">{!data.capabilities.csv && 'CSV exceeds 10,000 rows or 10 MiB. '}{!data.capabilities.print && 'Print exceeds 1,000 businesses or 10 MiB.'}</p>}
      <p className="report-muted">Use your browser’s print dialog to save the complete report as PDF. PowerPoint generation is unavailable.</p>
      {(message || download.message) && <div className="employee-banner employee-gray"><p>{message || download.message}</p><AnnounceEvent event={{ id: `report-output:${key}:${message}:${download.event}`, message: message || download.message, intent: 'status' }} />
        {(needsRefresh || download.needsRefresh) && <Button onClick={read.retry}>Refresh report</Button>}</div>}
    </Dialog>
    {printData && <ExecutivePrintableReport report={printData} onClose={finishPrint} />}
  </>
}
