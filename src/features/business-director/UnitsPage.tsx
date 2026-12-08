import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Users } from 'lucide-react'
import { Badge } from '../../components/ui/Badge.tsx'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { SkeletonTable } from '../../components/ui/Skeleton.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { DateRange } from '../employee/DateRange.tsx'
import { displayDate, isoWeek, shiftDate } from '../employee/date.ts'
import type { Selection } from '../employee/contracts.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { initialUnitsView, monthSelection, selectionParameters, unitsLocation } from './units-state.ts'
import type { UnitCatalogue, UnitHistoryView, UnitParticipation, UnitRoster, UnitSummary, UnitsView } from './units-contracts.ts'
import { UnitAvailability, UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'
import { UnitHistoryDialog } from './UnitHistoryDialog.tsx'
import { unitMissingMessage } from './UnitTaskDialog.tsx'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import './units.css'

const labels: Record<UnitParticipation, string> = { SUBMITTED: 'Submitted', NOT_SUBMITTED: 'Not submitted', ON_LEAVE: 'On leave', NOT_EXPECTED: 'Not expected', UNAVAILABLE: 'Unavailable' }
const percent = (value: number | null) => value === null ? 'Unavailable' : `${value}%`

export function UnitsPage({ headingRef, view: retained, onView, location, onNavigate, onSessionInvalid }: {
  headingRef: RefObject<HTMLHeadingElement | null>; view: UnitsView; onView: (value: UnitsView) => void
  location: string; onNavigate: (value: string) => void; onSessionInvalid: () => void
}) {
  const view = retained.location === location ? retained : initialUnitsView(location)
  useLayoutEffect(() => { if (retained.location !== location) onView(view) }, [retained.location, location, onView, view])
  const [rangeOpen, setRangeOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const rangeButton = useRef<HTMLButtonElement>(null)
  const rowOpener = useRef<HTMLElement>(null)
  const unitButtons = useRef(new Map<string, HTMLButtonElement>())
  const focusedUnit = useRef<string | null>(null)
  const params = selectionParameters(view.selection)
  const catalogueQuery = new URLSearchParams(params)
  catalogueQuery.set('page', String(view.page))
  const url = `/api/business-director/units?${catalogueQuery}`
  const catalogue = useEmployeeRead<UnitCatalogue>(view.error ? null : url, onSessionInvalid)
  useUnitForeground(catalogue.retry)
  const rosterQuery = new URLSearchParams(params)
  rosterQuery.set('page', String(view.rosterPage))
  const rosterUrl = view.unitId && !view.error ? `/api/business-director/units/${encodeURIComponent(view.unitId)}?${rosterQuery}` : null
  const roster = useEmployeeRead<UnitRoster>(rosterUrl, onSessionInvalid, unitMissingMessage)
  const data = catalogue.data
  const detail = roster.data
  const current = data?.currentWeekStart ?? detail?.currentWeekStart ?? null
  const last = data?.includedWeeks.at(-1)
  const anchor = view.anchor ?? (last && current ? last > current ? current : last : current)
  const range = view.selection?.kind === 'range' ? view.selection : null
  const previous = anchor && shiftDate(anchor, -7), next = anchor && shiftDate(anchor, 7)
  function update(nextView: UnitsView, writeUrl = false) {
    const target = writeUrl ? unitsLocation(nextView.selection, nextView.unitId) : location
    onView({ ...nextView, location: target })
    if (writeUrl) onNavigate(target)
  }
  const denied = useCallback(() => {
    setNotice(unitMissingMessage)
    const target = unitsLocation(view.selection)
    onView({ ...view, location: target, unitId: null, history: null, rosterPage: 1 })
    onNavigate(target)
    headingRef.current?.focus()
  }, [view, onView, onNavigate, headingRef])
  useEffect(() => {
    if (roster.error !== unitMissingMessage) return
    const timer = window.setTimeout(denied, 0)
    return () => window.clearTimeout(timer)
  }, [roster.error, denied])
  useEffect(() => {
    if (!detail || !view.unitId || focusedUnit.current === view.unitId) return
    const button = unitButtons.current.get(view.unitId)
    if (button) { button.focus(); focusedUnit.current = view.unitId }
  }, [detail, view.unitId])
  const select = (selection: Selection, selectedAnchor = anchor, mode: UnitsView['mode'] = selection.kind === 'range' ? 'range' : 'week') => {
    update({ ...view, selection, anchor: selectedAnchor, mode, page: 1, rosterPage: 1, history: null }, true)
  }
  const onHistory = (history: UnitHistoryView) => update({ ...view, history })
  const rows = data?.units.items ?? []
  const pinned = detail && !rows.some((unit) => unit.unitId === detail.unit.unitId) ? detail.unit : null
  const summaries = pinned ? [pinned, ...rows] : rows
  const open = (unit: UnitSummary) => {
    const unitId = view.unitId === unit.unitId ? null : unit.unitId
    focusedUnit.current = null
    update({ ...view, unitId, history: null, rosterPage: 1 }, true)
  }
  return <div className="manager-dashboard director-units">
    <div className="employee-heading manager-heading"><div><h1 ref={headingRef} tabIndex={-1}>Your business, unit by unit</h1>
      <p>Expand a unit to see its people and the work behind the numbers.</p></div>
      <div className="employee-week-controls" role="group" aria-label="Units period">
        <IconButton label="Previous week" disabled={!previous} onClick={() => previous && select({ kind: 'week', week: previous }, previous)}><ChevronLeft aria-hidden="true" /></IconButton>
        <span className="employee-period-label"><b>{range ? view.mode === 'month' ? 'Month' : 'Custom range' : anchor ? `Week ${isoWeek(anchor)}` : 'Workweek'}</b>
          <small>{range ? `${displayDate(range.from, false)} to ${displayDate(range.to)}` : anchor ? `${displayDate(anchor, false)} to ${displayDate(shiftDate(anchor, 4) ?? anchor)}` : 'Current week'}</small></span>
        <IconButton label="Next week" disabled={!next} onClick={() => next && select({ kind: 'week', week: next }, next)}><ChevronRight aria-hidden="true" /></IconButton>
        <IconButton ref={rangeButton} label="Open date range" disabled={!current} onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" /></IconButton>
        {range && <Button variant="ghost" size="small" onClick={() => anchor && select({ kind: 'week', week: anchor }, anchor)}>Clear range</Button>}
        <button type="button" className="employee-this-week" disabled={!current} onClick={() => current && select({ kind: 'week', week: current }, current)}>This week</button>
      </div>
    </div>
    {view.error ? <div className="employee-banner employee-amber"><p>{view.error}</p><a href="/business-director/units">Reset Units</a></div> : <>
      {notice && <p className="employee-banner employee-amber" role="status">{notice}</p>}
      <UnitFeedback read={catalogue} id={url} focusRef={headingRef} />
      {data && <UnitAvailability data={data} />}
      {catalogue.loading && !data && <SkeletonTable rows={2} cols={1} />}
      {pinned && <p className="employee-read-message">The selected unit is shown above this catalogue page.</p>}
      <div className="unit-stack">{summaries.map((summary) => {
        const expanded = view.unitId === summary.unitId
        const unit = expanded && detail ? detail.unit : summary
        const id = `unit-${summary.unitId}`
        return <section className="ui-card unit-accordion" key={summary.unitId}>
          <h2><button ref={(button) => { if (button) unitButtons.current.set(summary.unitId, button); else unitButtons.current.delete(summary.unitId) }}
            id={`${id}-heading`} type="button" className="unit-toggle" aria-expanded={expanded} aria-controls={`${id}-body`} onClick={() => open(unit)}>
            <Users aria-hidden="true" /><span><strong>{unit.name}</strong><small>{unit.employeeCount === null ? 'Employee count unavailable' : `${unit.employeeCount} ${unit.employeeCount === 1 ? 'employee' : 'employees'}`} · {unit.businessName}</small></span>
            {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}</button></h2>
          <div id={`${id}-body`} role="region" aria-labelledby={`${id}-heading`} hidden={!expanded} className="unit-body">
            {expanded && <>
              <UnitFeedback read={roster} id={rosterUrl ?? id} focusRef={headingRef} />
              {roster.loading && !detail ? <SkeletonTable rows={4} /> : detail && <>
                <dl className="unit-summary"><div><dt>Submission</dt><dd>{percent(detail.unit.submission)}</dd></div>
                  <div><dt>Completion</dt><dd>{percent(detail.unit.completion)}</dd></div><div><dt>Pending</dt><dd>{detail.unit.pending ?? 'Unavailable'}</dd></div></dl>
                <div className="unit-filterbar"><select aria-label="Unit period" value={view.mode === 'month' ? 'month' : 'week'} onChange={(event) => {
                  if (anchor) select(event.target.value === 'month' ? monthSelection(anchor) : { kind: 'week', week: anchor }, anchor, event.target.value === 'month' ? 'month' : 'week')
                }}><option value="week">Week</option><option value="month">Month</option></select>
                  <Button onClick={() => setRangeOpen(true)}><CalendarDays aria-hidden="true" />Date range</Button></div>
                <UnitAvailability data={detail} />
                {detail.rows.items.length ? <Table caption={`Employees in ${unit.name}`} headings={['Employee', 'Status', 'Tasks', 'Completion', 'Action']}>
                  {detail.rows.items.map((row) => <tr key={`${row.personId}:${row.week}`}><th scope="row">{row.name}
                    {detail.includedWeeks.length > 1 && <small className="unit-secondary">Week of {displayDate(row.week)}</small>}</th>
                    <td><Badge status={labels[row.participation]} /></td><td>{row.tasks ?? 'Unavailable'}</td><td>{row.excluded ? 'Excluded' : percent(row.completion)}</td>
                    <td><Button size="small" disabled={!row.canReadHistory || roster.stale || roster.loading} aria-label={`View history for ${row.name}, ${row.week}`} onClick={(event) => {
                      rowOpener.current = event.currentTarget
                      onHistory({ personId: row.personId, name: row.name, anchorWeek: row.week, origin: detail.selection, selection: detail.selection, status: 'ALL', page: 1, detail: null })
                    }}>View history</Button></td></tr>)}
                </Table> : <p className="manager-empty">{detail.rows.total ? 'No verified employees on this page.' : detail.complete ? 'No employees to show for this period.' : 'No verified employee rows. Results are incomplete.'}</p>}
                {!detail.complete && <p className="employee-read-message">{detail.rows.total} verified employee week records.</p>}
                <Pagination value={detail.rows} label="employee" onPage={(rosterPage) => { unitButtons.current.get(unit.unitId)?.focus(); update({ ...view, rosterPage }) }} />
              </>}
            </>}
          </div>
        </section>
      })}</div>
      {data && !summaries.length && <p className="manager-empty">{data.units.total ? 'No verified units on this page.' : 'No verified units for this period.'}</p>}
      {data && <Pagination value={data.units} label="unit catalogue" onPage={(page) => { headingRef.current?.focus(); update({ ...view, page }) }} />}
    </>}
    {rangeOpen && anchor && current && <DateRange selection={range} anchor={anchor} currentWeek={current} asOf={data?.asOf ?? detail?.asOf ?? ''}
      onClose={() => setRangeOpen(false)} onApply={(selection) => { select(selection ?? { kind: 'week', week: anchor }, anchor); setRangeOpen(false) }} />}
    {view.unitId && view.history && <UnitHistoryDialog key={`${view.unitId}:${view.history.personId}:${view.history.anchorWeek}`} unitId={view.unitId} history={view.history}
      onHistory={onHistory} onClose={() => update({ ...view, history: null })} onDenied={denied} onSessionInvalid={onSessionInvalid} openerRef={rowOpener} headingRef={headingRef} />}
  </div>
}
