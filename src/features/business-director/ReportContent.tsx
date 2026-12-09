import { Badge } from '../../components/ui/Badge.tsx'
import { taskStatuses } from '../employee/contracts.ts'
import { displayDate, displayTime } from '../employee/date.ts'
import { reportMonthLabel, reportWatDate } from './reports-contracts.ts'
import type { MonthlyReport, ReportTask } from './reports-contracts.ts'

export function ReportContent({ report, tasks, printing = false }: { report: Omit<MonthlyReport, 'tasks'>; tasks: ReportTask[]; printing?: boolean }) {
  return <div className="report-content">
    <span className="report-logo">workforce<span aria-hidden="true">.</span><small>GROUP</small></span>
    <p className="report-eyebrow">Weekly performance report</p><h2>Business performance</h2>
    <p className="report-muted">{report.business.name} · {reportMonthLabel(report.month)} · Generated {printing ? displayTime(report.generatedAt) : displayDate(reportWatDate(report.generatedAt))}</p>
    <p className="employee-banner employee-gray">How to read this report: only approved completions count. Awaiting approvals are separate. Workweeks belong to the month of their Friday. {report.complete ? 'All weekly records are verified.' : 'Partial report. Figures and tasks cover verified complete weeks only.'}</p>
    <div className="report-metrics">{[
      ['Total tasks', report.metrics.totalTasks], ['Approved completed', report.metrics.approved],
      ['Submission', report.metrics.submission === null ? null : `${report.metrics.submission}%`],
      ['Completion', report.metrics.completion === null ? null : `${report.metrics.completion}%`],
      ['In progress', report.metrics.inProgress], ['Awaiting approval', report.metrics.awaitingApproval],
    ].map(([label, value]) => <div key={label} className="report-metric ui-card"><span className="report-muted">{label}</span><strong>{value ?? 'Unavailable'}</strong></div>)}</div>
    {!report.complete && <div className="employee-banner employee-amber"><p>Missing or incomplete weeks:</p><ul>{report.includedWeeks.filter((week) => week.state !== 'FROZEN').map((week) => <li key={week.week}>Week of {displayDate(week.week)}: {week.state === 'OUTSIDE_COVERAGE' ? 'outside historical coverage' : 'required archive evidence unavailable'}.</li>)}</ul><p>CSV and PDF are unavailable until every week is verified.</p></div>}
    <h3 className="report-work-heading">The work behind the numbers</h3>
    {tasks.length ? printing ? <table className="report-print-table"><caption>All tasks in the monthly report</caption><thead><tr><th scope="col">Task</th><th scope="col">Employee and week</th><th scope="col">Status at close</th><th scope="col">Blocker or decline reason</th></tr></thead><tbody>{tasks.map((task) => <tr key={task.id}><th scope="row">{task.title}</th><td>{task.employee}<br />{displayDate(task.week)}</td><td>{taskStatuses[task.status]}</td><td>{task.reason ?? 'None'}</td></tr>)}</tbody></table>
      : <ul className="report-tasks">{tasks.map((task) => <li key={task.id} className="report-task"><div><h4>{task.title}</h4><p>{task.employee} · Week of {displayDate(task.week)}</p>{task.reason && <p>{task.reason}</p>}</div><Badge status={taskStatuses[task.status]} /></li>)}</ul> : <p className="report-muted">{report.complete ? 'No tasks in this report.' : 'No tasks from verified complete weeks to show.'}</p>}
    {!!report.excludedEmployeeWeeks && <p className="report-muted">{report.excludedEmployeeWeeks} employee week records have no expected working days and are excluded from rates and tasks. Reason unavailable.</p>}
  </div>
}
