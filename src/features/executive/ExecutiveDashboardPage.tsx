import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, FileText, Users } from 'lucide-react'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { Card } from '../../components/ui/Card.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { SkeletonTable, SkeletonText } from '../../components/ui/Skeleton.tsx'
import { DateRange } from '../employee/DateRange.tsx'
import { Pagination } from '../employee/Pagination.tsx'
import { displayDate, isoWeek, shiftDate } from '../employee/date.ts'
import type { Selection } from '../employee/contracts.ts'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { TeamTrend } from '../line-manager/TeamTrend.tsx'
import { UnitFeedback } from '../business-director/UnitFeedback.tsx'
import { useUnitForeground } from '../business-director/unit-hooks.ts'
import type { ExecutiveBusiness, ExecutiveDashboard, ExecutiveView } from './contracts.ts'
import { figureText } from './contracts.ts'
import { HierarchyLink } from './HierarchyLink.tsx'
import { useHierarchyFocus } from './hierarchy-focus.ts'
import { hierarchyLocation } from './hierarchy-state.ts'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import '../business-director/director-dashboard.css'
import './executive.css'

function BusinessChart({ rows, selection, onNavigate }: { rows: ExecutiveBusiness[]; selection: Selection; onNavigate: (href: string, state?: unknown) => void }) {
  return <><ul className="manager-chart-legend"><li className="manager-series-submission"><span aria-hidden="true" />Submission rate</li><li className="manager-series-completion"><span aria-hidden="true" />Approved completion</li></ul>
    <div className="executive-business-chart">{rows.map((row) => <div className="executive-business-row" key={row.businessId}><span><HierarchyLink href={hierarchyLocation(selection, row.businessId)} focusKey={`dashboard:chart:${row.businessId}`} onNavigate={onNavigate}>{row.name ?? 'Unavailable'}</HierarchyLink></span>
      <div className="executive-bar-pair" aria-hidden="true">{(['submission', 'completion'] as const).map((key) => <div key={key} className={`director-bar manager-series-${key}`}><span>{row.metrics[key].state === 'AVAILABLE' && <i style={{ width: `${row.metrics[key].value}%` }} />}</span><small>{figureText(row.metrics[key], true)}</small></div>)}</div>
    </div>)}</div>
    <details className="manager-chart-data"><summary>View chart data</summary><Table caption="Business comparison data" headings={['Business', 'Submission rate', 'Approved completion']}>
      {rows.map((row) => <tr key={row.businessId}><th scope="row"><HierarchyLink href={hierarchyLocation(selection, row.businessId)} focusKey={`dashboard:business:${row.businessId}`} onNavigate={onNavigate}>{row.name ?? 'Unavailable'}</HierarchyLink></th><td>{figureText(row.metrics.submission, true)}</td><td>{figureText(row.metrics.completion, true)}</td></tr>)}
    </Table></details></>
}

export function ExecutiveDashboardPage({ headingRef, view, onView, onNavigate, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: ExecutiveView; onView: (view: ExecutiveView) => void; onNavigate: (href: string, state?: unknown) => void; onSessionInvalid: () => void
}) {
  const params = new URLSearchParams(view.selection?.kind === 'week' ? { week: view.selection.week } : view.selection?.kind === 'range' ? { from: view.selection.from, to: view.selection.to } : undefined)
  params.set('businessPage', String(view.businessPage)); params.set('unitPage', String(view.unitPage))
  const url = `/api/executive/dashboard?${params}`, read = useEmployeeRead<ExecutiveDashboard>(url, onSessionInvalid), data = read.data
  useUnitForeground(read.retry)
  useHierarchyFocus(!!data && !read.loading, window.location.pathname + window.location.search, headingRef)
  const [rangeOpen, setRangeOpen] = useState(false), rangeButton = useRef<HTMLButtonElement>(null)
  const calendar = data ? { currentWeekStart: data.currentWeekStart, asOf: data.asOf } : view.calendar
  const current = calendar?.currentWeekStart ?? null, anchor = view.anchor ?? current, range = view.selection?.kind === 'range' ? view.selection : null
  const previous = anchor && shiftDate(anchor, -7), next = anchor && shiftDate(anchor, 7), loading = read.loading && !data
  const choose = (selection: Selection, selectedAnchor = anchor) => onView({ selection, anchor: selectedAnchor, businessPage: 1, unitPage: 1, calendar })
  const cards = [
    { key: 'employees', label: 'Total employees', detail: 'Active workforce, including leave', icon: Users },
    { key: 'submission', label: 'Submission rate', detail: 'Submitted / expected, excluding leave', icon: FileText },
    { key: 'completion', label: 'Completion rate', detail: 'Approved / eligible tasks', icon: CircleCheck },
  ] as const
  return <div className="manager-dashboard executive-dashboard">
    <header className="employee-heading manager-heading"><div><p className="eyebrow">Organisation overview</p><h1 ref={headingRef} tabIndex={-1}>Every business. One shared view.</h1><p>The organisation’s pulse, at a glance.</p></div>
      <div className="employee-week-controls" role="group" aria-label="Dashboard period"><IconButton label="Previous week" disabled={!previous} onClick={() => previous && choose({ kind: 'week', week: previous }, previous)}><ChevronLeft aria-hidden="true" /></IconButton>
        <span className="employee-period-label"><b>{range ? 'Custom range' : anchor ? `Week ${isoWeek(anchor)}` : 'Workweek'}</b><small>{range ? `${displayDate(range.from, false)} to ${displayDate(range.to)}` : anchor ? `${displayDate(anchor, false)} to ${displayDate(shiftDate(anchor, 4) ?? anchor)}` : 'Current week'}</small></span>
        <IconButton label="Next week" disabled={!next} onClick={() => next && choose({ kind: 'week', week: next }, next)}><ChevronRight aria-hidden="true" /></IconButton>
        <IconButton ref={rangeButton} label="Open date range" disabled={!current} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" /></IconButton>
        {range && <Button variant="ghost" size="small" onClick={() => anchor && choose({ kind: 'week', week: anchor })}>Clear range</Button>}
        <button type="button" className="employee-this-week" disabled={!current} onClick={() => current && choose({ kind: 'week', week: current }, current)}>This week</button>
      </div></header>
    <UnitFeedback read={read} id={url} focusRef={headingRef} label="Executive dashboard" />
    {data && <><p className="employee-banner employee-gray">Small group performance and totals that could reveal it are withheld. Proven employee headcounts remain visible.</p>
      {range && <p className="manager-range-summary">{data.includedWeeks.length ? `Includes ${data.includedWeeks.length} whole ${data.includedWeeks.length === 1 ? 'workweek' : 'workweeks'}.` : 'No workweeks fall within this range.'}</p>}
      {data.weeks.some((week) => week.state !== 'AVAILABLE') && <div className="employee-banner employee-gray"><ul>{data.weeks.filter((week) => week.state !== 'AVAILABLE').map((week) => <li key={week.week}>{displayDate(week.week)}: {week.state === 'NOT_OPEN' ? 'Not open. Future weeks are excluded.' : week.state === 'OUTSIDE_COVERAGE' ? 'Outside historical coverage. Excluded from these figures.' : 'Unavailable. Required archive evidence is incomplete.'}</li>)}</ul></div>}</>}
    <dl className="manager-metrics executive-metrics">{cards.map(({ key, label, detail, icon: Icon }) => <div key={key} className="manager-metric"><dt>{label}<Icon aria-hidden="true" /></dt>
      <dd className="manager-metric-value">{loading ? <SkeletonText width="short" /> : data?.metrics[key].state === 'AVAILABLE' ? figureText(data.metrics[key], key !== 'employees') : <span>{data ? figureText(data.metrics[key]) : 'Unavailable'}</span>}</dd><dd>{detail}</dd></div>)}</dl>
    <div className="manager-pair"><Card title="Business comparison" description="Submission and completion, side by side">
      {loading ? <SkeletonTable rows={3} cols={3} /> : data?.businesses.items.length ? <BusinessChart rows={data.businesses.items} selection={data.selection} onNavigate={onNavigate} /> : <p className="manager-empty">{data?.businesses.total ? 'No businesses on this page.' : 'No verified businesses to show for this period.'}</p>}
      {data && (data.businesses.total > 25 || data.businesses.page > 1) && <Pagination value={data.businesses} label="business comparison" onPage={(businessPage) => { headingRef.current?.focus(); onView({ ...view, businessPage, calendar }) }} />}
    </Card><Card title="Weekly trend">{loading ? <SkeletonTable rows={3} cols={3} /> : data ? <TeamTrend weeks={data.trend.map((week) => ({ week: week.week, submission: week.submission.value, completion: week.completion.value }))}
      caption="Weekly organisation trend data" formatValue={(week, key) => figureText(data.trend.find((point) => point.week === week)![key], true)} /> : <p className="manager-empty">Trend data is unavailable.</p>}</Card></div>
    <section className="ui-card executive-unit-card" aria-labelledby="executive-units-title"><header className="ui-card-head"><h2 id="executive-units-title">Unit comparison</h2><p>Read-only overview</p></header>
      {loading ? <SkeletonTable rows={5} cols={4} /> : data && <>{data.units.items.length ? <Table caption="Executive unit comparison" headings={['Unit', 'Business', 'Submission', 'Completion']}>
        {data.units.items.map((row) => <tr key={`${row.businessId}:${row.unitId}`}><th scope="row"><HierarchyLink href={hierarchyLocation(data.selection, row.businessId, row.unitId)} focusKey={`dashboard:unit:${row.businessId}:${row.unitId}`} onNavigate={onNavigate}>{row.name ?? 'Unavailable'}</HierarchyLink></th><td>{row.businessName ?? 'Unavailable'}</td><td>{figureText(row.metrics.submission, true)}</td><td>{figureText(row.metrics.completion, true)}</td></tr>)}
      </Table> : <p className="manager-empty">{data.units.total ? 'No units on this page.' : 'No verified units to show for this period.'}</p>}
        <Pagination value={data.units} label="unit comparison" onPage={(unitPage) => { headingRef.current?.focus(); onView({ ...view, unitPage, calendar }) }} /></>}
    </section>
    {rangeOpen && current && anchor && <DateRange selection={range} anchor={anchor} currentWeek={current} asOf={calendar?.asOf ?? ''} onClose={() => setRangeOpen(false)}
      onApply={(selection) => { choose(selection ?? { kind: 'week', week: anchor }); setRangeOpen(false) }} />}
  </div>
}
