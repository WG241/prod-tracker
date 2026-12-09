import { useLayoutEffect, useRef, useState } from 'react'
import type { ExecutiveBusiness, ExecutiveSummary } from './contracts.ts'
import { figureText } from './contracts.ts'
import type { ExecutiveMonthlyReport } from './reports-contracts.ts'
import { reportMonthLabel } from '../business-director/reports-contracts.ts'
import { displayTime } from '../employee/date.ts'

type Content = Omit<ExecutiveMonthlyReport, 'businesses'>
const figures = (metrics: ExecutiveSummary) => <><td>{figureText(metrics.employees)}</td><td>{figureText(metrics.submission, true)}</td><td>{figureText(metrics.completion, true)}</td></>
export function ExecutiveReportContent({ report, businesses, printing = false }: { report: Content; businesses: ExecutiveBusiness[]; printing?: boolean }) {
  const region = useRef<HTMLDivElement>(null), [overflow, setOverflow] = useState(false)
  useLayoutEffect(() => {
    const element = region.current
    if (!element || printing) return
    const measure = () => setOverflow(element.scrollWidth > element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    measure()
    return () => observer.disconnect()
  }, [printing])
  return <article className="report-content executive-report-content">
    <div className="report-logo">workforce<span aria-hidden="true">.</span><small>GROUP</small></div>
    <p className="report-eyebrow">Monthly performance report</p><h2>Organisation-wide performance</h2>
    <p className="report-muted">Workforce Group · {reportMonthLabel(report.month)} · Generated {displayTime(report.generatedAt)}</p>
    <p className={`employee-banner ${report.complete ? 'employee-gray' : 'employee-amber'}`}>{report.complete ? 'Verified frozen workweeks. Headcount counts distinct employees; rates use the recorded work across the month. Small group figures remain withheld.' : 'This report is incomplete. Monthly figures and outputs are unavailable. Verified weekly group figures appear below.'}</p>
    <div className="report-metrics">{([['Employees', 'employees'], ['Submission rate', 'submission'], ['Completion rate', 'completion']] as const).map(([label, field]) => <div className="report-metric ui-card" key={field}><span>{label}</span><strong>{figureText(report.metrics[field], field !== 'employees')}</strong></div>)}</div>
    <div ref={region} className={printing ? '' : 'executive-report-table'} tabIndex={!printing && overflow ? 0 : undefined} role={printing ? undefined : 'region'} aria-label={printing ? undefined : report.complete ? 'Business comparison scroll area' : 'Weekly group figures scroll area'}>
      <table className="report-print-table"><caption>{report.complete ? 'Business comparison' : 'Verified weekly group figures'}</caption><thead><tr><th scope="col">{report.complete ? 'Business' : 'Week starting'}</th><th scope="col">Employees</th><th scope="col">Submission rate</th><th scope="col">Completion rate</th></tr></thead>
        <tbody>{report.complete ? businesses.map((business) => <tr key={business.businessId}><th scope="row">{business.name ?? 'Unavailable'}</th>{figures(business.metrics)}</tr>) : report.weekly.map((week) => <tr key={week.week}><th scope="row">{week.week}</th>{figures(week.metrics)}</tr>)}</tbody>
      </table>
    </div>
    {report.complete && !businesses.length && <p className="report-muted">No businesses on this page.</p>}
    {!report.complete && <><h3 className="report-work-heading">Workweek availability</h3><ul className="report-week-availability">{report.includedWeeks.map((week) => <li key={week.week}>{week.week}: {week.state === 'FROZEN' ? 'Verified frozen workweek.' : week.state === 'CURRENT' ? 'This week is still open.' : week.state === 'NOT_OPEN' ? 'This week is not open.' : week.state === 'OUTSIDE_COVERAGE' ? 'Outside historical coverage.' : 'Required archive evidence is unavailable.'}</li>)}</ul>{!report.weekly.length && <p className="report-muted">No verified weekly group figures are available.</p>}</>}
  </article>
}
