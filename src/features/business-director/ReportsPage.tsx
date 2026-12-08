import { useId, useRef } from 'react'
import type { RefObject } from 'react'
import { Download, FileText } from 'lucide-react'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Pagination } from '../employee/Pagination.tsx'
import { displayDate } from '../employee/date.ts'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { ReportPreview } from './ReportPreview.tsx'
import type { ReportCatalogue, ReportsView } from './reports-contracts.ts'
import { reportFilename, reportMonthLabel, reportWatDate } from './reports-contracts.ts'
import { UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'
import { useRecordsExport } from './useRecordsExport.ts'
import { reportOutputMessages } from './report-output.ts'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import './reports.css'

export function ReportsPage({ headingRef, view, onView, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: ReportsView; onView: (view: ReportsView) => void; onSessionInvalid: () => void
}) {
  const url = `/api/business-director/reports?page=${view.page}`
  const read = useEmployeeRead<ReportCatalogue>(url, onSessionInvalid), data = read.data
  useUnitForeground(read.retry)
  const latest = data?.latestComplete, fresh = !!data && !read.loading && !read.stale
  const download = useRecordsExport({ key: `${url}:${data?.asOf}:${latest?.viewTag}:${fresh}`, url: `/api/business-director/reports/${latest?.month}/export.csv`,
    enabled: fresh && !!latest, viewTag: latest?.viewTag ?? null, filename: latest ? reportFilename(latest.month) : undefined, messages: reportOutputMessages, onSessionInvalid })
  const section = useRef<HTMLHeadingElement>(null), opener = useRef<HTMLElement>(null), id = useId()
  return <div className="manager-dashboard director-reports">
    <header className="employee-heading manager-heading"><div><h1 ref={headingRef} tabIndex={-1}>Reports with the full picture</h1><p>A readable record of the work, its outcomes, and the decisions behind them.</p></div></header>
    <p className="employee-banner employee-gray">Preview and CSV export use verified frozen weekly records. PDF uses your browser’s print dialog. PowerPoint generation is unavailable.</p>
    <UnitFeedback read={read} id={url} focusRef={headingRef} label="monthly reports" />
    <section className="ui-card reports-catalogue" aria-labelledby={id}>
      <header className="reports-card-head"><div><h2 id={id} ref={section} tabIndex={-1}>Monthly reports</h2><p>Automatically generated for your reporting scope.</p></div>
        <div className="reports-raw"><div className="report-tile-actions"><Button disabled={read.loading} onClick={read.retry}>Refresh reports</Button><Button disabled={!fresh || !latest || download.needsRefresh} busy={download.busy} onClick={() => void download.download()}><Download aria-hidden="true" />Raw data · CSV</Button></div><small>{latest ? `Latest complete: ${reportMonthLabel(latest.month)}` : 'No complete month available'}</small></div></header>
      {read.loading && !data && <p className="manager-empty">Loading monthly reports…</p>}
      {data && <>{data.reports.items.length ? <ul className="reports-list">{data.reports.items.map((report) => <li key={report.month} className="report-tile">
        <FileText className="report-tile-icon" aria-hidden="true" /><div className="report-tile-title"><h3>{data.business.name} · {reportMonthLabel(report.month)}</h3><p>Monthly performance · Scheduled {displayDate(reportWatDate(report.scheduledAt))} · {report.complete ? 'Complete' : 'Partial'}</p></div>
        <div className="report-tile-actions">{['Preview', 'PDF'].map((action) => <Button key={action} disabled={!fresh || (action === 'PDF' && !report.capabilities.print)} ref={(button) => {
          if (button && view.preview?.month === report.month && view.preview.printFocus === (action === 'PDF')) opener.current = button
        }} aria-label={`${action} ${reportMonthLabel(report.month)}`} onClick={(event) => { opener.current = event.currentTarget; onView({ ...view, preview: { month: report.month, page: 1, printFocus: action === 'PDF' } }) }}>{action}</Button>)}
          <Button disabled title="PowerPoint generation is unavailable" aria-label={`PPT ${reportMonthLabel(report.month)} unavailable`}>PPT</Button></div>
      </li>)}</ul> : <p className="manager-empty">{data.coverage ? 'No monthly reports are scheduled yet.' : 'Monthly reports are unavailable because historical coverage is not established.'}</p>}
        <Pagination value={data.reports} label="report" onPage={(page) => { section.current?.focus(); onView({ page, preview: null }) }} /></>}
    </section>
    {download.message && <div className="employee-banner employee-gray"><p>{download.message}</p><AnnounceEvent event={{ id: `report-csv:${url}:${download.event}`, message: download.message, intent: download.failed ? 'alert' : 'status' }} /></div>}
    {view.preview && <ReportPreview key={view.preview.month} month={view.preview.month} page={view.preview.page} printFocus={view.preview.printFocus}
      onPage={(page) => onView({ ...view, preview: { ...view.preview!, page } })} onClose={() => onView({ ...view, preview: null })}
      onSessionInvalid={onSessionInvalid} openerRef={opener} headingRef={section} />}
  </div>
}
