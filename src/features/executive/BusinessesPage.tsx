import type { RefObject } from 'react'
import { Building2, CircleCheck, Eye, FileText, List, OctagonAlert, ShieldCheck, Umbrella, Users } from 'lucide-react'
import { Card } from '../../components/ui/Card.tsx'
import { SkeletonTable } from '../../components/ui/Skeleton.tsx'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Pagination } from '../employee/Pagination.tsx'
import type { Selection } from '../employee/contracts.ts'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { selectionParameters } from '../business-director/units-state.ts'
import { UnitFeedback } from '../business-director/UnitFeedback.tsx'
import { useUnitForeground } from '../business-director/unit-hooks.ts'
import type { HierarchyRead, DirectorLabel, BusinessDetail, UnitDetail } from './hierarchy-contracts.ts'
import type { Figure } from './contracts.ts'
import { figureText } from './contracts.ts'
import { HierarchyLink } from './HierarchyLink.tsx'
import { hierarchyHistory, useHierarchyFocus } from './hierarchy-focus.ts'
import { hierarchyLocation, parseHierarchyLocation } from './hierarchy-state.ts'
import { HierarchyPeriod } from './HierarchyPeriod.tsx'
import { ScopeTrendChart, StatusBreakdown, UnitComparison } from './ScopeCharts.tsx'
import '../employee/employee.css'
import '../line-manager/manager-dashboard.css'
import '../business-director/director-dashboard.css'
import './executive.css'
import './hierarchy.css'

const directorText = (label: DirectorLabel) => label.state === 'AVAILABLE' ? label.value : label.state === 'UNASSIGNED' ? 'Unassigned' : 'Unavailable'
const peopleText = (value: Figure) => value.state === 'AVAILABLE' ? `${value.value} ${value.value === 1 ? 'employee' : 'employees'}` : `Employees: ${figureText(value)}`

export function BusinessesPage({ location, headingRef, onNavigate, onSessionInvalid }: {
  location: string; headingRef: RefObject<HTMLHeadingElement | null>; onNavigate: (href: string, state?: unknown) => void; onSessionInvalid: () => void
}) {
  const route = parseHierarchyLocation(location), params = selectionParameters(route.selection)
  if (!route.unitId) params.set('page', String(route.page))
  const endpoint = `/api/executive/businesses${route.businessId ? `/${encodeURIComponent(route.businessId)}${route.unitId ? `/units/${encodeURIComponent(route.unitId)}` : ''}` : ''}?${params}`
  const read = useEmployeeRead<HierarchyRead>(route.error ? null : endpoint, onSessionInvalid, 'This business or unit is not available for the selected period.')
  useUnitForeground(read.retry)
  const data = read.data, selection = data?.selection ?? route.selection
  useHierarchyFocus(!!data && !read.loading || !!read.error || !!route.error, location, headingRef)
  const effectiveLocation = hierarchyLocation(selection, route.businessId, route.unitId, route.page)
  function go(href: string) {
    const target = parseHierarchyLocation(href), state = hierarchyHistory(), samePeriod = JSON.stringify(selection) === JSON.stringify(target.selection)
    const organisation = samePeriod && state.organisation ? state.organisation : hierarchyLocation(target.selection)
    const business = samePeriod && state.business ? state.business : hierarchyLocation(target.selection, target.businessId)
    let next = { organisation, business, organisationFocus: samePeriod ? state.organisationFocus : undefined, businessFocus: samePeriod ? state.businessFocus : undefined, executiveFocus: undefined as string | undefined }
    if (!route.businessId && target.businessId) next = { ...next, organisation: effectiveLocation, organisationFocus: state.executiveFocus }
    if (route.businessId && !route.unitId && target.unitId) next = { ...next, business: effectiveLocation, businessFocus: state.executiveFocus }
    if (!target.businessId) next.executiveFocus = next.organisationFocus
    else if (!target.unitId && route.unitId) next.executiveFocus = next.businessFocus
    onNavigate(href, next)
  }
  const state = hierarchyHistory()
  const root = state.organisation && JSON.stringify(parseHierarchyLocation(state.organisation).selection) === JSON.stringify(selection) ? state.organisation : hierarchyLocation(selection)
  const parent = state.business && JSON.stringify(parseHierarchyLocation(state.business).selection) === JSON.stringify(selection) ? state.business : hierarchyLocation(selection, route.businessId)
  const changePeriod = (next: Selection) => go(hierarchyLocation(next, route.businessId, route.unitId))
  const link = (href: string, key: string, label: string) => <HierarchyLink href={href} focusKey={key} onNavigate={go}>{label}</HierarchyLink>
  return <div className="manager-dashboard executive-dashboard executive-hierarchy">
    {route.businessId && <nav className="hierarchy-breadcrumb" aria-label="Organisation breadcrumbs">{link(root, 'breadcrumb:organisation', 'Organisation')}<span aria-hidden="true">›</span>
      {route.unitId ? <>{link(parent, 'breadcrumb:business', data?.kind === 'unit' ? data.businessName ?? 'Unavailable' : 'Business')}<span aria-hidden="true">›</span><span>{data?.kind === 'unit' ? data.name ?? 'Unavailable' : 'Unit'}</span></> : <span>{data?.kind === 'business' ? data.name ?? 'Unavailable' : 'Business'}</span>}
    </nav>}
    {data?.kind === 'unit' ? <section className="hierarchy-unit-hero"><span className="hierarchy-unit-avatar" aria-hidden="true">{data.name?.slice(0, 1) ?? 'U'}</span><div><p className="eyebrow">Unit performance</p><h1 ref={headingRef} tabIndex={-1}>{data.name ?? 'Unavailable'}</h1><p><Building2 aria-hidden="true" />{data.businessName ?? 'Unavailable'}<Users aria-hidden="true" />{peopleText(data.metrics.employees)}</p></div></section>
      : <header className="employee-heading manager-heading"><div><h1 ref={headingRef} tabIndex={-1}>{data?.kind === 'business' ? data.name ?? 'Unavailable' : route.businessId ? 'Businesses' : 'How the organisation connects'}</h1><p>{route.businessId ? 'Performance and unit analytics for this business.' : 'Businesses, units, and the leaders responsible for them.'}</p></div></header>}
    {route.error ? <p className="employee-banner employee-amber">{route.error}</p> : <UnitFeedback read={read} id={endpoint} focusRef={headingRef} label="organisation summary" />}
    {(read.error || route.error) && route.businessId && <p>{link(hierarchyLocation(selection), 'reset:organisation', 'Return to Organisation')}</p>}
    {read.loading && !data && !route.error && <SkeletonTable rows={5} cols={3} />}
    {data && <>
      <HierarchyPeriod data={data} onSelect={changePeriod} />
      {(!data.directoryComplete || data.weeks.some((week) => week.state !== 'AVAILABLE')) && <div className="employee-banner employee-gray"><p>Some selected directory or reporting evidence is unavailable. Figures retain their own availability state.</p><ul>{data.weeks.filter((week) => week.state !== 'AVAILABLE').map((week) => <li key={week.week}>{week.week}: {week.state === 'NOT_OPEN' ? 'Not open; excluded.' : week.state === 'OUTSIDE_COVERAGE' ? 'Outside coverage; excluded.' : 'Unavailable evidence.'}</li>)}</ul></div>}
      <AnnounceEvent event={{ id: `hierarchy:${endpoint}:${data.asOf}`, message: `${data.kind === 'organisation' ? 'Organisation' : data.name ?? 'Scope'} summary loaded.`, intent: 'status' }} />
      {data.kind === 'organisation' ? <Card title="Workforce Group" actions={<span className="hierarchy-read-only"><Eye aria-hidden="true" />Read-only</span>} className="hierarchy-tree">
        {data.businesses.items.length ? <ul>{data.businesses.items.map((business) => <li key={business.businessId}><div className="hierarchy-node"><Building2 aria-hidden="true" /><div><h3>{link(hierarchyLocation(data.selection, business.businessId), `business:${business.businessId}`, business.name ?? 'Unavailable')}</h3><small>Director · {directorText(business.director)}</small></div><small>{peopleText(business.employees)}</small></div>
          <ul className="hierarchy-children">{business.units.items.map((unit) => <li className="hierarchy-node" key={unit.unitId}><Users aria-hidden="true" />{link(hierarchyLocation(data.selection, business.businessId, unit.unitId), `unit:${business.businessId}:${unit.unitId}`, unit.name ?? 'Unavailable')}<small>{peopleText(unit.metrics.employees)}</small></li>)}</ul>
          {business.units.total > 25 && <p className="hierarchy-more">{link(hierarchyLocation(data.selection, business.businessId, null, 2), `more:${business.businessId}`, `Browse more units (${business.unitCount ?? 'total unavailable'})`)}</p>}
          {!business.units.items.length && <p className="hierarchy-empty">{business.unitCount === 0 ? 'No units in this business for this period.' : 'No verified units to show.'}</p>}
        </li>)}</ul> : <p className="manager-empty">{data.directoryComplete ? 'No businesses in this period.' : 'No verified businesses to show for this period.'}</p>}
        <Pagination value={data.businesses} label="business" onPage={(page) => go(hierarchyLocation(data.selection, null, null, page))} />
      </Card> : data.kind === 'business' ? <>
        <HierarchyMetrics data={data} />
        <div className="manager-pair"><Card title="Unit performance" description="Submission and completion by unit">{data.units.items.length ? <UnitComparison rows={data.units.items} onNavigate={go} href={(unit) => hierarchyLocation(data.selection, data.businessId, unit.unitId)} /> : <p className="manager-empty">No verified units to compare.</p>}</Card><ScopeTrendChart points={data.trend} title="Weekly trend" /></div>
        <Card title="Units" description={`${data.units.total} ${data.directoryComplete ? 'units' : 'verified units'}`} className="hierarchy-unit-list"><div className="hierarchy-unit-tiles">{data.units.items.map((unit) => <HierarchyLink className="hierarchy-unit-tile" key={unit.unitId} href={hierarchyLocation(data.selection, data.businessId, unit.unitId)} focusKey={`tile:${data.businessId}:${unit.unitId}`} onNavigate={go}><b>{unit.name ?? 'Unavailable'}</b><small>{peopleText(unit.metrics.employees)}</small></HierarchyLink>)}</div>
          {!data.units.items.length && <p className="manager-empty">{data.units.total ? 'No units on this page.' : data.directoryComplete ? 'No units in this business for this period.' : 'No verified units to show.'}</p>}
          <Pagination value={data.units} label="unit" onPage={(page) => go(hierarchyLocation(data.selection, data.businessId, null, page))} /></Card>
      </> : <><HierarchyMetrics data={data} /><div className="manager-pair hierarchy-unit-analytics"><ScopeTrendChart points={data.trend} title="Unit trend" /><StatusBreakdown metrics={data.metrics} /></div></>}
    </>}
  </div>
}
function HierarchyMetrics({ data }: { data: BusinessDetail | UnitDetail }) {
  const entries = data.kind === 'business' ? [
    { label: 'People', value: data.metrics.employees, icon: Users, detail: 'Employees in this business' },
    { label: 'Submission rate', value: data.metrics.submission, percent: true, icon: FileText, detail: 'Submitted / expected Employee weeks' },
    { label: 'Completion rate', value: data.metrics.completion, percent: true, icon: CircleCheck, detail: 'Approved / eligible tasks' },
    { label: 'On leave', value: data.metrics.leave, icon: Umbrella, detail: 'Verified full week leave' },
  ] : [
    { label: 'Completion rate', value: data.metrics.completion, percent: true, icon: CircleCheck, detail: 'Approved / eligible tasks' },
    { label: 'Submission rate', value: data.metrics.submission, percent: true, icon: FileText, detail: 'Submitted / expected Employee weeks' },
    { label: 'People in unit', value: data.metrics.employees, icon: Users, detail: 'Including zero task and leave weeks' },
    { label: 'Tasks in period', value: data.metrics.tasks, icon: List, detail: 'Reportable tasks; cancelled work excluded' },
    { label: 'Approved', value: data.metrics.approved, icon: ShieldCheck, detail: 'Manager-verified completions' },
    { label: 'Blocked / declined', value: data.metrics.blockedOrDeclined, icon: OctagonAlert, detail: 'Blocked and declined tasks' },
  ]
  return <dl className={data.kind === 'business' ? 'manager-metrics hierarchy-business-metrics' : 'hierarchy-unit-kpis'}>{entries.map(({ label, value, icon: Icon, detail, percent }) => <div className={data.kind === 'business' ? 'manager-metric' : 'hierarchy-kpi'} key={label}><dt>{label}<Icon aria-hidden="true" /></dt><dd className={data.kind === 'business' ? 'manager-metric-value' : 'hierarchy-kpi-value'}>{value.state === 'AVAILABLE' ? figureText(value, percent) : <span>{figureText(value)}</span>}</dd><dd>{detail}</dd></div>)}</dl>
}
