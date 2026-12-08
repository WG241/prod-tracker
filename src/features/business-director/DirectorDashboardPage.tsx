import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Clock, FileText, Hourglass, List, OctagonAlert, Umbrella, X } from 'lucide-react'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { Card } from '../../components/ui/Card.tsx'
import { SkeletonTable, SkeletonText } from '../../components/ui/Skeleton.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { DateRange } from '../employee/DateRange.tsx'
import { displayDate, displayTime, isoWeek, shiftDate } from '../employee/date.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import type { Page, Selection } from '../employee/contracts.ts'
import { TeamTrend } from '../line-manager/TeamTrend.tsx'
import type { Availability, DirectorDashboard, DirectorMetrics, DirectorSection, DirectorView, UnitComparison } from './contracts.ts'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import './director-dashboard.css'
import { unitsLocation } from './units-state.ts'

const pageKeys = { units: 'unitPage', backlog: 'backlogPage', blockers: 'blockerPage' } as const
const metricCards = [
  { key: 'submission', label: 'Submission rate', detail: 'Submitted / expected, excluding leave', icon: FileText },
  { key: 'completion', label: 'Completion rate', detail: 'Approved / eligible tasks', icon: CircleCheck },
  { key: 'totalTasks', label: 'Total tasks', detail: 'Deliverables in this period', icon: List },
  { key: 'approved', label: 'Approved', detail: 'Manager-verified completions', icon: CircleCheck },
  { key: 'inProgress', label: 'In progress', detail: 'Work currently in motion', icon: Clock },
  { key: 'awaitingApproval', label: 'Awaiting approval', detail: 'Listed separately from eligible tasks', icon: Hourglass },
  { key: 'peopleOnLeave', label: 'People on leave', detail: 'Excluded from both rates', icon: Umbrella },
] as const
const availabilityText: Record<Availability, string> = {
  CURRENT: 'Current week', FROZEN: 'Figures at week close', UNAVAILABLE: 'Unavailable, required historical or reporting evidence is incomplete.',
  NOT_OPEN: 'Not open, future workweeks are excluded from these figures.', OUTSIDE_COVERAGE: 'Outside historical coverage, excluded from these figures.',
}

function parameters(view: DirectorView) {
  const query = new URLSearchParams(view.selection?.kind === 'week' ? { week: view.selection.week }
    : view.selection?.kind === 'range' ? { from: view.selection.from, to: view.selection.to } : undefined)
  for (const section of Object.keys(pageKeys) as DirectorSection[]) if ((view.pages[section] ?? 1) > 1) query.set(pageKeys[section], String(view.pages[section]))
  return query.toString()
}

function Metrics({ values, loading }: { values?: DirectorMetrics; loading: boolean }) {
  return <dl className="manager-metrics director-metrics">
    {metricCards.map(({ key, label, detail, icon: Icon }) => <div className="manager-metric" key={key}>
      <dt>{label}<Icon aria-hidden="true" /></dt>
      <dd className="manager-metric-value">{loading ? <SkeletonText width="short" /> : values?.[key] == null ? <span>Unavailable</span>
        : `${values[key]}${key === 'submission' || key === 'completion' ? '%' : ''}`}</dd>
      <dd>{detail}</dd>
    </div>)}
  </dl>
}

function Pager({ value, label, onPage }: { value: Page<unknown>; label: string; onPage: (page: number) => void }) {
  return value.total > value.pageSize || value.page > 1 ? <Pagination value={value} label={label} onPage={onPage} /> : null
}

function UnitChart({ rows }: { rows: UnitComparison[] }) {
  return <>
    <ul className="manager-chart-legend"><li className="manager-series-submission"><span aria-hidden="true" />Submission rate</li>
      <li className="manager-series-completion"><span aria-hidden="true" />Approved completion</li></ul>
    <div className="director-unit-chart" aria-hidden="true">{rows.map((row) => <div className="director-unit-row" key={row.unitId}>
      <span>{row.name}</span><div>{(['submission', 'completion'] as const).map((key) => <div className={`director-bar manager-series-${key}`} key={key}>
        <span><i style={{ width: `${row[key] ?? 0}%` }} /></span><small>{row[key] === null ? 'Unavailable' : `${row[key]}%`}</small>
      </div>)}</div>
    </div>)}</div>
    <details className="manager-chart-data"><summary>View chart data</summary>
      <Table caption="Unit comparison data" headings={['Unit', 'Submission rate', 'Approved completion']}>{rows.map((row) => <tr key={row.unitId}>
        <th scope="row">{row.name}</th><td>{row.submission === null ? 'Unavailable' : `${row.submission}%`}</td><td>{row.completion === null ? 'Unavailable' : `${row.completion}%`}</td>
      </tr>)}</Table>
    </details>
  </>
}

export function DirectorDashboardPage({ headingRef, view, onView, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: DirectorView; onView: (value: DirectorView) => void; onSessionInvalid: () => void
}) {
  const params = parameters(view)
  const read = useEmployeeRead<DirectorDashboard>(`/api/business-director/dashboard${params ? `?${params}` : ''}`, onSessionInvalid)
  const { retry } = read
  const data = read.data
  const [rangeOpen, setRangeOpen] = useState(false)
  const rangeButton = useRef<HTMLButtonElement>(null)
  const [attempt, setAttempt] = useState(0)
  const current = data?.currentWeekStart ?? null
  const anchor = view.anchor ?? current
  const range = view.selection?.kind === 'range' ? view.selection : null
  const previous = anchor && shiftDate(anchor, -7), next = anchor && shiftDate(anchor, 7)
  const loading = !data && !read.error
  const stale = !!data && (read.stale || read.loading)
  const selectionKey = JSON.stringify(data?.selection ?? view.selection)
  const hidden = view.dismissed?.selection === selectionKey ? view.dismissed.ids : []
  const dismiss = (id: string) => { onView({ ...view, dismissed: { selection: selectionKey, ids: [...hidden, id] } }); headingRef.current?.focus() }
  const refresh = () => { setAttempt((old) => old + 1); read.retry(); headingRef.current?.focus() }
  const select = (selection: Selection, nextAnchor = anchor) => onView({ selection, anchor: nextAnchor, pages: {} })
  const onPage = (section: DirectorSection, page: number) => { onView({ ...view, pages: { ...view.pages, [section]: page } }); headingRef.current?.focus() }
  useEffect(() => {
    const foreground = () => { if (document.visibilityState === 'visible') retry() }
    window.addEventListener('focus', foreground)
    document.addEventListener('visibilitychange', foreground)
    return () => { window.removeEventListener('focus', foreground); document.removeEventListener('visibilitychange', foreground) }
  }, [retry])
  const pendingMessage = data?.backlog.unavailable ? 'Some pending routing could not be verified. Only verified requests are shown.' : ''
  return <div className="manager-dashboard director-dashboard">
    <div className="employee-heading manager-heading"><div><p className="eyebrow">Business overview</p>
      <h1 ref={headingRef} tabIndex={-1}>{data?.business.name ?? 'Your business'}</h1><p>The shape of the week across your business.</p></div>
      <div className="employee-week-controls" role="group" aria-label="Dashboard period">
        <IconButton label="Previous week" disabled={!previous} onClick={() => previous && select({ kind: 'week', week: previous }, previous)}><ChevronLeft aria-hidden="true" /></IconButton>
        <span className="employee-period-label"><b>{range ? 'Custom range' : anchor ? `Week ${isoWeek(anchor)}` : 'Workweek'}</b>
          <small>{range ? `${displayDate(range.from, range.from.slice(0, 4) !== range.to.slice(0, 4))} to ${displayDate(range.to)}`
            : anchor ? `${displayDate(anchor, false)} to ${displayDate(shiftDate(anchor, 4) ?? anchor)}` : 'Current week'}</small></span>
        <IconButton label="Next week" disabled={!next} onClick={() => next && select({ kind: 'week', week: next }, next)}><ChevronRight aria-hidden="true" /></IconButton>
        <IconButton ref={rangeButton} label="Open date range" disabled={!current} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" /></IconButton>
        {range && <Button size="small" variant="ghost" onClick={() => anchor && select({ kind: 'week', week: anchor })}>Clear range</Button>}
        <button type="button" className="employee-this-week" disabled={!current} onClick={() => current && select({ kind: 'week', week: current }, current)}>This week</button>
      </div>
    </div>
    {loading && <AnnounceEvent event={{ id: `director-loading:${params}:${attempt}`, message: 'Loading business dashboard…', intent: 'status' }} />}
    {read.error && !data && <div className="employee-banner employee-amber"><p>{read.error}</p><Button onClick={refresh}>Retry</Button>
      <AnnounceEvent event={{ id: `director-error:${params}:${attempt}`, message: read.error, intent: 'alert' }} /></div>}
    {stale && data && <div className="employee-banner employee-amber"><p>{read.error || 'This dashboard may be out of date.'} Last loaded {displayTime(data.asOf)}.</p>
      <Button size="small" onClick={refresh}>Reload latest</Button><AnnounceEvent event={{ id: `director-stale:${params}:${attempt}`, message: 'This dashboard may be out of date.', intent: 'status' }} /></div>}
    {data && <>
      {range && <p className="manager-range-summary">{data.includedWeeks.length ? `Includes ${data.includedWeeks.length} whole workweeks.` : 'No workweeks fall within this range.'}</p>}
      {data.weeks.some((week) => !['CURRENT', 'FROZEN'].includes(week.availability)) && <div className="employee-banner employee-gray"><ul>
        {data.weeks.filter((week) => !['CURRENT', 'FROZEN'].includes(week.availability)).map((week) => <li key={week.week}>{displayDate(week.week)}: {availabilityText[week.availability]}</li>)}
      </ul></div>}
      {data.metrics.peopleOnLeave === null && data.metrics.submission !== null && <p className="manager-range-summary">Historical expected days do not establish a full week of leave. The leave count is unavailable.</p>}
    </>}
    <div className="manager-sections" aria-busy={loading || undefined}>
      <Metrics values={data?.metrics} loading={loading} />
      <div className="manager-pair">
        <Card title="Unit comparison" description="Submission and completion, side by side">
          {loading ? <SkeletonTable rows={3} cols={3} /> : data?.units.items.length ? <UnitChart rows={data.units.items} />
            : <p className="manager-empty">{data?.units.total ? 'No units on this page.' : 'No verified units to show for this period.'}</p>}
          {data && <Pager value={data.units} label="unit comparison" onPage={(page) => onPage('units', page)} />}
        </Card>
        <Card title="Weekly trend">{loading ? <SkeletonTable rows={3} cols={3} /> : data ? <TeamTrend weeks={data.trend} caption="Weekly business trend data" /> : <p className="manager-empty">Trend data is unavailable.</p>}</Card>
      </div>
      <div className="manager-pair">
        <Card title="Manager approval backlog">
          {pendingMessage && <p className="manager-range-summary">{pendingMessage}</p>}
          {loading ? <SkeletonTable rows={2} cols={2} /> : !data?.backlog.items.length ? <p className="manager-empty">{data?.backlog.total ? 'No managers on this page.' : 'No verified pending requests for this period.'}</p>
            : <ul className="director-backlog">{data.backlog.items.map((row) => <li key={`${row.reviewerId}:${row.unitId}`}>
              <div><strong>{row.reviewerName}</strong><small>{row.unitName} · {row.count} awaiting</small></div>
              <span className={row.overdue ? 'manager-overdue' : undefined}>{row.oldestDays} {row.oldestDays === 1 ? 'day' : 'days'}{row.overdue ? ' · Overdue' : ''}</span>
              <a className="ui-button ui-button-ghost ui-button-small" href={unitsLocation(row.target.selection, row.target.unitId)} aria-label={`View unit ${row.unitName}`}>View unit</a>
            </li>)}</ul>}
          {data && <Pager value={data.backlog} label="manager backlog" onPage={(page) => onPage('backlog', page)} />}
        </Card>
        <Card title="Stale & repeated blockers">
          {data?.blockers.unavailable && <p className="manager-range-summary">Blockers are unavailable for some selected workweeks.</p>}
          {loading ? <SkeletonTable rows={2} cols={2} /> : !data?.blockers.items.length ? <p className="manager-empty">{data?.blockers.total ? 'No blockers on this page.' : 'No verified stale or repeated blockers to show.'}</p>
            : <ul className="director-blockers">{data.blockers.items.filter((row) => !hidden.includes(row.id)).map((row) => <li className={`employee-banner ${row.stale ? 'employee-amber' : 'employee-gray'}`} key={row.id}>
              {row.stale ? <OctagonAlert aria-hidden="true" /> : <Clock aria-hidden="true" />}<div><strong>{row.title}</strong><p>{row.reason}</p><small>{row.ownerName} · {displayDate(row.week)} · {[row.stale && 'Past planned end', row.repeated && 'Blocked in consecutive weeks'].filter(Boolean).join(' · ')}</small></div>
              <IconButton label={`Dismiss blocker ${row.title}`} onClick={() => dismiss(row.id)}><X aria-hidden="true" /></IconButton>
            </li>)}</ul>}
          {data && <Pager value={data.blockers} label="blocker" onPage={(page) => onPage('blockers', page)} />}
        </Card>
      </div>
      {data?.backlog.overdue && !hidden.includes('overdue') && <div className="employee-banner employee-amber"><Hourglass aria-hidden="true" />
        <p>Overdue approvals need a manager’s attention. See the backlog for context.</p><IconButton label="Dismiss overdue message" onClick={() => dismiss('overdue')}><X aria-hidden="true" /></IconButton></div>}
    </div>
    {rangeOpen && anchor && current && <DateRange selection={range} anchor={anchor} currentWeek={current} asOf={data?.asOf ?? ''} onClose={() => setRangeOpen(false)}
      onApply={(value) => { select(value?.kind === 'range' ? value : { kind: 'week', week: anchor }); setRangeOpen(false) }} />}
  </div>
}
