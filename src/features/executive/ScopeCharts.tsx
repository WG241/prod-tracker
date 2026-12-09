import { Card } from '../../components/ui/Card.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { TeamTrend } from '../line-manager/TeamTrend.tsx'
import { figureText } from './contracts.ts'
import type { ExecutiveUnit } from './contracts.ts'
import type { ScopeTrend, UnitMetrics } from './hierarchy-contracts.ts'
import { HierarchyLink } from './HierarchyLink.tsx'

export function ScopeTrendChart({ points, title }: { points: ScopeTrend[]; title: string }) {
  return <Card title={title}><TeamTrend weeks={points.map((point) => ({ week: point.week, submission: point.submission.value, completion: point.completion.value }))}
    caption={`${title} data`} formatValue={(week, key) => figureText(points.find((point) => point.week === week)![key], true)} /></Card>
}
export function UnitComparison({ rows, onNavigate, href }: { rows: ExecutiveUnit[]; onNavigate: (href: string, state?: unknown) => void; href: (row: ExecutiveUnit) => string }) {
  return <><ul className="manager-chart-legend"><li className="manager-series-submission"><span aria-hidden="true" />Submission rate</li><li className="manager-series-completion"><span aria-hidden="true" />Approved completion</li></ul>
    <div className="executive-business-chart">{rows.map((row) => <div className="executive-business-row" key={row.unitId}><span><HierarchyLink href={href(row)} focusKey={`chart:${row.businessId}:${row.unitId}`} onNavigate={onNavigate}>{row.name ?? 'Unavailable'}</HierarchyLink></span><div className="executive-bar-pair" aria-hidden="true">{(['submission', 'completion'] as const).map((key) => <div key={key} className={`director-bar manager-series-${key}`}><span>{row.metrics[key].state === 'AVAILABLE' && <i style={{ width: `${row.metrics[key].value}%` }} />}</span><small>{figureText(row.metrics[key], true)}</small></div>)}</div></div>)}</div>
    <details className="manager-chart-data"><summary>View chart data</summary><Table caption="Unit performance data" headings={['Unit', 'Submission rate', 'Approved completion']}>{rows.map((row) => <tr key={row.unitId}><th scope="row"><HierarchyLink href={href(row)} focusKey={`comparison:${row.businessId}:${row.unitId}`} onNavigate={onNavigate}>{row.name ?? 'Unavailable'}</HierarchyLink></th><td>{figureText(row.metrics.submission, true)}</td><td>{figureText(row.metrics.completion, true)}</td></tr>)}</Table></details></>
}
export function StatusBreakdown({ metrics }: { metrics: UnitMetrics }) {
  const buckets = [{ key: 'approved', label: 'Completed / approved', tone: 'success' }, { key: 'inProgress', label: 'In progress', tone: 'info' }, { key: 'awaitingApproval', label: 'Awaiting approval', tone: 'warning' }, { key: 'blockedOrDeclined', label: 'Blocked / declined', tone: 'danger' }] as const
  const maximum = Math.max(0, ...buckets.flatMap(({ key }) => metrics[key].state === 'AVAILABLE' ? [metrics[key].value!] : []))
  return <Card title="Status breakdown" description="Share of unit work in this period"><div className="hierarchy-breakdown" aria-hidden="true">{buckets.map(({ key, label, tone }) => <div key={key} className="hierarchy-breakdown-row"><span>{label}</span><div className="hierarchy-track">{metrics[key].state === 'AVAILABLE' && <i className={`hierarchy-tone-${tone}`} style={{ width: `${maximum ? metrics[key].value! / maximum * 100 : 0}%` }} />}</div><b>{figureText(metrics[key])}</b></div>)}</div>
    <details className="manager-chart-data"><summary>View chart data</summary><Table caption="Status breakdown data" headings={['Status', 'Tasks']}>{buckets.map(({ key, label }) => <tr key={key}><th scope="row">{label}</th><td>{figureText(metrics[key])}</td></tr>)}</Table></details>
  </Card>
}
