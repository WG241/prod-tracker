import { useId, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal } from 'lucide-react'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { SelectField } from '../../components/ui/Field.tsx'
import { SkeletonTable } from '../../components/ui/Skeleton.tsx'
import { Table } from '../../components/ui/Table.tsx'
import type { Selection } from '../employee/contracts.ts'
import { DateRange } from '../employee/DateRange.tsx'
import { displayDate, isoWeek, shiftDate } from '../employee/date.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { FrozenRecordDrawer } from './FrozenRecordDrawer.tsx'
import { recordStatuses } from './records-contracts.ts'
import type { RecordList, RecordStatus, RecordRow, RecordsView } from './records-contracts.ts'
import { selectionParameters } from './units-state.ts'
import { UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'
import { useRecordsExport } from './useRecordsExport.ts'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import './records.css'

export function PerformanceRecordsPage({ headingRef, view, onView, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: RecordsView; onView: (next: RecordsView) => void; onSessionInvalid: () => void
}) {
  const params = selectionParameters(view.selection)
  params.set('search', view.search.trim().toLowerCase()); params.set('status', view.status)
  const exportParams = params.toString()
  params.set('page', String(view.page))
  const url = `/api/business-director/performance-records?${params}`
  const read = useEmployeeRead<RecordList>(url, onSessionInvalid)
  useUnitForeground(read.retry)
  const data = read.data, latest = data?.latestFrozenWeek ?? null
  const last = data?.includedWeeks.at(-1)
  const anchor = view.anchor ?? (data?.selection.kind === 'week' ? data.selection.week : last && latest ? last > latest ? latest : last : latest)
  const range = view.selection?.kind === 'range' ? view.selection : null
  const previous = anchor && shiftDate(anchor, -7), next = anchor && shiftDate(anchor, 7)
  const [filtersOpen, setFiltersOpen] = useState(false), [rangeOpen, setRangeOpen] = useState(false), [notice, setNotice] = useState('')
  const filterButton = useRef<HTMLButtonElement>(null), tableHeading = useRef<HTMLHeadingElement>(null), opener = useRef<HTMLElement>(null)
  const rowButtons = useRef(new Map<string, HTMLButtonElement>())
  const filterId = useId()
  const eligible = !!data?.complete && !!data.viewTag && !read.loading && !read.stale
  const download = useRecordsExport({ key: `${url}:${data?.viewTag}:${data?.asOf}:${eligible}`, url: `/api/business-director/performance-records/export.csv?${data ? new URLSearchParams({ ...Object.fromEntries(selectionParameters(data.selection)), search: data.filters.search, status: data.filters.status }) : exportParams}`,
    selection: data?.selection ?? null, viewTag: data?.viewTag ?? null, enabled: eligible, onSessionInvalid })
  const choose = (selection: Selection, selectedAnchor = anchor) => onView({ ...view, selection, anchor: selectedAnchor, page: 1, drawer: null })
  const change = (nextView: RecordsView) => { setNotice(''); onView({ ...nextView, page: 1, drawer: null }) }
  const open = (row: RecordRow) => {
    if (!row.canRead || read.stale || read.loading) return
    opener.current = rowButtons.current.get(`${row.personId}:${row.week}`) ?? tableHeading.current
    onView({ ...view, drawer: { personId: row.personId, name: row.name, week: row.week, page: 1 } })
  }
  return <div className="manager-dashboard director-records">
    <header className="employee-heading manager-heading"><div><h1 ref={headingRef} tabIndex={-1}>Performance records</h1><p>Frozen weekly records. Final outcomes, with sign-off clearly recorded.</p></div>
      <Button busy={download.busy} disabled={!eligible || download.needsRefresh} onClick={() => void download.download()}><Download aria-hidden="true" />Export CSV</Button></header>
    <div className="records-toolbar"><div className="employee-week-controls" role="group" aria-label="Records period">
      <IconButton label="Previous week" disabled={!previous} onClick={() => previous && choose({ kind: 'week', week: previous }, previous)}><ChevronLeft aria-hidden="true" /></IconButton>
      <span className="employee-period-label"><b>{range ? 'Custom range' : anchor ? `Week ${isoWeek(anchor)}` : 'Frozen week'}</b><small>{range ? `${displayDate(range.from, false)} to ${displayDate(range.to)}` : anchor ? `${displayDate(anchor, false)} to ${displayDate(shiftDate(anchor, 4) ?? anchor)}` : 'Latest closed week'}</small></span>
      <IconButton label="Next week" disabled={!next || !latest || next > latest} onClick={() => next && choose({ kind: 'week', week: next }, next)}><ChevronRight aria-hidden="true" /></IconButton>
      <IconButton label="Open date range" disabled={!data} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" /></IconButton>
      <button className="employee-this-week" type="button" disabled={!latest} onClick={() => latest && choose({ kind: 'week', week: latest }, latest)}>This week</button></div>
      <div className="records-search-controls"><label className="records-search"><Search aria-hidden="true" /><span className="sr-only">Search employees</span>
        <input value={view.search} maxLength={120} placeholder="Search employees…" onChange={(event) => change({ ...view, search: event.target.value })} /></label>
        <Button ref={filterButton} aria-expanded={filtersOpen} aria-controls={filterId} onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal aria-hidden="true" />Filters</Button></div></div>
    {filtersOpen && <div id={filterId} className="records-filters" role="region" aria-label="Record filters" onKeyDown={(event) => { if (event.key === 'Escape') { setFiltersOpen(false); filterButton.current?.focus() } }}>
      <SelectField label="Status" description="On leave is unavailable because frozen records do not capture the leave classification." value={view.status} onChange={(event) => change({ ...view, status: event.target.value as RecordStatus })}>
        {Object.entries(recordStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}<option value="ON_LEAVE" disabled>On leave</option></SelectField>
      <Button disabled={!data} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" />Date range</Button>
      <Button onClick={() => change({ ...view, search: '', status: 'ALL', selection: anchor ? { kind: 'week', week: anchor } : null })}>Clear filters</Button></div>}
    {data && data.currentWeekStart > data.latestFrozenWeek && data.selection.kind === 'week' && data.selection.week === data.latestFrozenWeek && <p className="employee-banner employee-gray">This week is still open. Showing the latest frozen week.</p>}
    <UnitFeedback read={read} id={url} focusRef={headingRef} label="performance records" />
    {notice && <p className="employee-banner employee-amber">{notice}<AnnounceEvent event={{ id: `records-denied:${notice}`, message: notice, intent: 'alert' }} /></p>}
    {data && !data.complete && <div className="employee-banner employee-amber"><p>{data.includedWeeks.length ? 'Results are incomplete. Counts describe verified records only. CSV export is unavailable.' : 'No workweeks fall within this period. CSV export is unavailable.'}</p></div>}
    {data && data.availability.some((week) => week.state !== 'FROZEN') && <details className="records-availability"><summary>Period availability</summary><ul>{data.availability.filter((week) => week.state !== 'FROZEN').map((week) => <li key={week.week}>{displayDate(week.week)}: {week.state === 'CURRENT' ? 'This week is still open.' : week.state === 'NOT_OPEN' ? 'This week is not open.' : week.state === 'OUTSIDE_COVERAGE' ? 'Outside historical coverage.' : 'Required archive evidence is unavailable.'}</li>)}</ul></details>}
    {download.message && <div className={`employee-banner ${download.failed ? 'employee-amber' : 'employee-gray'}`}><p>{download.message}</p>
      {download.needsRefresh && <Button size="small" onClick={() => { headingRef.current?.focus(); read.retry() }}>Refresh records</Button>}
      <AnnounceEvent event={{ id: `records-export:${url}:${download.event}:${download.message}`, message: download.message, intent: download.failed ? 'alert' : 'status' }} /></div>}
    <section className="ui-card records-table-card" aria-labelledby={`${filterId}-table`}><h2 ref={tableHeading} id={`${filterId}-table`} tabIndex={-1} className="sr-only">Frozen employee records</h2>
      {read.loading && !data ? <SkeletonTable rows={5} cols={7} /> : data && <>
        {data.records.items.length ? <Table caption="Frozen employee records" headings={['Employee', 'Unit', 'Manager', 'Tasks', 'Approved', 'Blocked', 'Completion ↓']}>
          {data.records.items.map((row) => <tr key={`${row.personId}:${row.week}`} onClick={() => open(row)}><th scope="row"><button ref={(button) => {
            const key = `${row.personId}:${row.week}`
            if (button) rowButtons.current.set(key, button); else rowButtons.current.delete(key)
            if (view.drawer?.personId === row.personId && view.drawer.week === row.week) opener.current = button
          }} type="button" className="records-name" disabled={!row.canRead || read.loading || read.stale} aria-label={`Open frozen record for ${row.name}, ${row.week}`} onClick={(event) => { event.stopPropagation(); open(row) }}>{row.name}</button>
            {data.includedWeeks.length > 1 && <small className="records-secondary">Week of {displayDate(row.week)}</small>}</th>
            <td>{row.unitName}</td><td>{row.managerName}</td><td>{row.tasks ?? 'Unavailable'}</td><td>{row.approved ?? 'Unavailable'}</td><td>{row.blocked ?? 'Unavailable'}</td>
            <td><span className={`records-rate ${row.completion === null ? 'records-rate-neutral' : row.completion >= 75 ? 'records-rate-green' : 'records-rate-amber'}`}>{row.excluded ? 'Excluded' : row.completion === null ? 'Unavailable' : `${row.completion}%`}</span>{row.excluded && <small className="records-secondary">Reason unavailable</small>}</td></tr>)}
        </Table> : <p className="manager-empty">{data.records.total ? 'No verified records on this page.' : data.complete ? 'No records match these filters.' : 'No verified records to show. Results are incomplete.'}</p>}
        {!data.complete && <p className="employee-read-message">{data.records.total} verified employee week records.</p>}
        <Pagination value={data.records} label="record" onPage={(page) => { tableHeading.current?.focus(); onView({ ...view, page, drawer: null }) }} />
      </>}
    </section>
    {rangeOpen && data && anchor && latest && <DateRange selection={range} anchor={anchor} currentWeek={latest} asOf={data.asOf} onClose={() => setRangeOpen(false)} onApply={(selection) => { choose(selection ?? { kind: 'week', week: anchor }); setRangeOpen(false) }} />}
    {view.drawer && <FrozenRecordDrawer key={`${view.drawer.personId}:${view.drawer.week}`} target={view.drawer} onPage={(page) => onView({ ...view, drawer: { ...view.drawer!, page } })}
      onClose={() => onView({ ...view, drawer: null })} onDenied={() => { onView({ ...view, drawer: null }); setNotice('This frozen record is not available.'); tableHeading.current?.focus() }}
      onSessionInvalid={onSessionInvalid} openerRef={opener} headingRef={tableHeading} />}
  </div>
}
