import { useId, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { SelectField } from '../../components/ui/Field.tsx'
import { SkeletonTable } from '../../components/ui/Skeleton.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { DateRange } from '../employee/DateRange.tsx'
import { Pagination } from '../employee/Pagination.tsx'
import { displayDate, isoWeek, shiftDate } from '../employee/date.ts'
import type { Selection } from '../employee/contracts.ts'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { UnitFeedback } from '../business-director/UnitFeedback.tsx'
import { useUnitForeground } from '../business-director/unit-hooks.ts'
import { selectionParameters } from '../business-director/units-state.ts'
import { useRecordsExport } from '../business-director/useRecordsExport.ts'
import { figureText } from './contracts.ts'
import type { ExecutiveRecords, ExecutiveRecordsView } from './records-contracts.ts'
import { executiveRecordsFilename } from './records-contracts.ts'
import { ExecutiveReportCatalogue } from './ExecutiveReportCatalogue.tsx'
import type { ReportsView } from '../business-director/reports-contracts.ts'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import '../business-director/records.css'
import './executive.css'
import './records.css'

export function ExecutiveReportsPage({ headingRef, view, onView, monthlyView, onMonthlyView, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: ExecutiveRecordsView; onView: (view: ExecutiveRecordsView) => void; monthlyView: ReportsView; onMonthlyView: (view: ReportsView) => void; onSessionInvalid: () => void
}) {
  return <div className="manager-dashboard executive-records"><header className="employee-heading manager-heading"><div><h1 ref={headingRef} tabIndex={-1}>Reports with the full picture</h1><p>A readable record of the work, its outcomes, and the decisions behind them.</p></div></header>
    <ExecutiveReportCatalogue headingRef={headingRef} view={monthlyView} onView={onMonthlyView} onSessionInvalid={onSessionInvalid} />
    <ExecutiveRecordsSection view={view} onView={onView} onSessionInvalid={onSessionInvalid} />
  </div>
}
function ExecutiveRecordsSection({ view, onView, onSessionInvalid }: {
  view: ExecutiveRecordsView; onView: (view: ExecutiveRecordsView) => void; onSessionInvalid: () => void
}) {
  const params = selectionParameters(view.selection)
  if (view.businessId) params.set('businessId', view.businessId)
  params.set('page', String(view.page))
  const url = `/api/executive/performance-records?${params}`, read = useEmployeeRead<ExecutiveRecords>(url, onSessionInvalid), data = read.data
  useUnitForeground(read.retry)
  const heading = useRef<HTMLHeadingElement>(null), id = useId(), [rangeOpen, setRangeOpen] = useState(false)
  const calendar = data ? { latestFrozenWeek: data.latestFrozenWeek, currentWeekStart: data.currentWeekStart, asOf: data.asOf } : view.calendar
  const latest = calendar?.latestFrozenWeek ?? null, anchor = view.anchor ?? (data?.selection.kind === 'week' ? data.selection.week : data?.includedWeeks.at(-1) ?? latest)
  const range = view.selection?.kind === 'range' ? view.selection : null, previous = anchor && shiftDate(anchor, -7), next = anchor && shiftDate(anchor, 7)
  const select = (selection: Selection) => onView({ ...view, selection, anchor: selection.kind === 'week' ? selection.week : null, page: 1, calendar })
  const eligible = !!data && data.csv.state === 'READY' && !!data.csv.viewTag && !read.loading && !read.stale
  const exportParams = selectionParameters(data?.selection ?? view.selection)
  if (data?.businessId) exportParams.set('businessId', data.businessId)
  const download = useRecordsExport({ key: `${url}:${data?.csv.viewTag}:${data?.asOf}:${eligible}`, url: `/api/executive/performance-records/export.csv?${exportParams}`, viewTag: data?.csv.viewTag ?? null,
    enabled: eligible, filename: data ? executiveRecordsFilename(data.selection) : undefined, onSessionInvalid })
  const unknown = !!view.businessId && !data?.businesses.some((business) => business.businessId === view.businessId)
  return <section aria-labelledby={id}>
    <header className="executive-records-heading"><div><h2 id={id} ref={heading} tabIndex={-1}>Performance records</h2><p>Frozen business performance by workweek.</p></div><Button busy={download.busy} disabled={!eligible || download.needsRefresh} onClick={() => void download.download()}><Download aria-hidden="true" />Export CSV</Button></header>
    <div className="records-toolbar"><div className="employee-week-controls" role="group" aria-label="Records period">
      <IconButton label="Previous week" disabled={!previous} onClick={() => previous && select({ kind: 'week', week: previous })}><ChevronLeft aria-hidden="true" /></IconButton>
      <span className="employee-period-label"><b>{range ? 'Custom range' : anchor ? `Week ${isoWeek(anchor)}` : 'Frozen week'}</b><small>{range ? `${displayDate(range.from, false)} to ${displayDate(range.to)}` : anchor ? `${displayDate(anchor, false)} to ${displayDate(shiftDate(anchor, 4) ?? anchor)}` : 'Latest closed week'}</small></span>
      <IconButton label="Next week" disabled={!next || !latest || next > latest} onClick={() => next && select({ kind: 'week', week: next })}><ChevronRight aria-hidden="true" /></IconButton>
      <IconButton label="Open date range" disabled={!calendar || !anchor} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" /></IconButton>
      <button type="button" className="employee-this-week" disabled={!latest} onClick={() => latest && select({ kind: 'week', week: latest })}>Latest closed week</button>
      {range && <Button variant="ghost" size="small" onClick={() => anchor && select({ kind: 'week', week: anchor })}>Clear range</Button>}
    </div><SelectField label="Business" value={view.businessId ?? ''} onChange={(event) => onView({ ...view, businessId: event.target.value || null, page: 1, calendar })}>
      <option value="">All businesses</option>{unknown && <option value={view.businessId!}>Unavailable selection</option>}
      {data?.businesses.map((business) => <option value={business.businessId} key={business.businessId}>{business.name ?? 'Unavailable'}</option>)}
    </SelectField></div>
    <UnitFeedback read={read} id={url} focusRef={heading} label="performance records" />
    {data && <>
      {data.state !== 'COMPLETE' && <p className="employee-banner employee-amber">{data.state === 'EMPTY_PERIOD' ? 'No workweeks fall within this period. CSV export is unavailable.' : 'Results are incomplete. Counts describe verified business week records only. CSV export is unavailable.'}</p>}
      {data.state === 'COMPLETE' && <p className="employee-read-message">Complete frozen selection. Small group figures remain withheld where needed.</p>}
      {data.csv.state === 'TOO_LARGE' && <p className="employee-banner employee-amber">This export exceeds 10,000 rows or 10 MiB. Choose a smaller period or one business.</p>}
      {data.availability.some((week) => week.state !== 'FROZEN') && <details className="records-availability"><summary>Period availability</summary><ul>{data.availability.filter((week) => week.state !== 'FROZEN').map((week) => <li key={week.week}>{displayDate(week.week)}: {week.state === 'CURRENT' ? 'This week is still open.' : week.state === 'NOT_OPEN' ? 'This week is not open.' : week.state === 'OUTSIDE_COVERAGE' ? 'Outside historical coverage.' : 'Required archive evidence is unavailable.'}</li>)}</ul></details>}
      <AnnounceEvent event={{ id: `executive-records:${url}:${data.asOf}`, message: `${data.records.total} ${data.state === 'COMPLETE' ? '' : 'verified '}business week records loaded. ${data.state === 'COMPLETE' ? 'Selection complete.' : data.state === 'EMPTY_PERIOD' ? 'No workweeks in this period.' : 'Results are incomplete.'}`, intent: 'status' }} />
    </>}
    {download.message && <div className={`employee-banner ${download.failed ? 'employee-amber' : 'employee-gray'}`}><p>{download.message}</p>{download.needsRefresh && <Button size="small" onClick={() => { heading.current?.focus(); read.retry() }}>Refresh records</Button>}<AnnounceEvent event={{ id: `executive-export:${url}:${download.event}`, message: download.message, intent: download.failed ? 'alert' : 'status' }} /></div>}
    <section className="ui-card records-table-card" aria-label="Frozen business records">
      {read.loading && !data ? <SkeletonTable rows={5} cols={5} /> : data && <>
        {data.records.items.length ? <Table caption="Frozen business records" headings={['Week starting', 'Business', 'Employees', 'Submission rate', 'Completion rate']}>
          {data.records.items.map((row) => <tr key={`${row.week}:${row.businessId}`}><td>{row.week}</td><th scope="row">{row.name ?? 'Unavailable'}</th><td>{figureText(row.metrics.employees)}</td><td>{figureText(row.metrics.submission, true)}</td><td>{figureText(row.metrics.completion, true)}</td></tr>)}
        </Table> : <p className="manager-empty">{data.records.total ? 'No records on this page.' : data.state === 'COMPLETE' ? 'No records match this selection.' : data.state === 'EMPTY_PERIOD' ? 'No workweeks in this period.' : 'No verified records to show. Results are incomplete.'}</p>}
        {data.state !== 'COMPLETE' && <p className="employee-read-message">{data.records.total} verified business week records.</p>}
        <Pagination value={data.records} label="record" onPage={(page) => { heading.current?.focus(); onView({ ...view, page, calendar }) }} />
      </>}
    </section>
    {rangeOpen && anchor && calendar && latest && <DateRange selection={range} anchor={anchor} currentWeek={calendar.currentWeekStart} asOf={calendar.asOf} onClose={() => setRangeOpen(false)} onApply={(selection) => { select(selection ?? { kind: 'week', week: anchor }); setRangeOpen(false) }} />}
  </section>
}
