import { createHash } from 'node:crypto'
import type { ExecutiveBusiness, ExecutiveSummary } from '../../src/features/executive/contracts.ts'
import { figureText } from '../../src/features/executive/contracts.ts'
import type { ExecutiveReportEntry } from '../../src/features/executive/reports-contracts.ts'
import { monthWeeks, reportSchedule } from '../business-director/report-calendar.ts'
import type { Tx } from '../business-director/scope.ts'
import { isoDay } from '../data-model/calendar.ts'
import { monday } from '../employee/calendar.ts'
import { csvLimits, CsvLimitFailure, writeCsv } from '../exports/csv.ts'
import { clock } from '../line-manager/reads.ts'
import { compareLabels } from './projection.ts'
import { releaseRange, releaseWeek, summary } from './release.ts'
import { executiveReporting } from './reporting.ts'
import { executiveWeekAvailability } from './week-availability.ts'

export function executiveReportCsv(month: string, metrics: ExecutiveSummary, businesses: ExecutiveBusiness[]) {
  if (businesses.length + 1 > csvLimits.rows) throw new CsvLimitFailure()
  function* rows() {
    for (const row of [{ scope: 'Group', name: 'Workforce Group', metrics }, ...businesses.map((business) => ({ ...business, scope: 'Business' }))]) {
      yield [month, row.scope, row.name ?? 'Unavailable', figureText(row.metrics.employees), figureText(row.metrics.submission, true), figureText(row.metrics.completion, true)]
    }
  }
  return writeCsv(['Month', 'Scope', 'Name', 'Employees', 'Submission rate', 'Completion rate'], rows())
}
export const executivePrintFits = (value: unknown, rows: number) => rows <= 1000 && Buffer.byteLength(JSON.stringify(value), 'utf8') <= csvLimits.bytes

export async function projectExecutiveMonths(tx: Tx, actorId: string, months: string[], monthEndDay: number, at: Date) {
  const current = monday(at), all = await executiveReporting(tx, months.flatMap(monthWeeks), current, at)
  const byDate = new Map(all.map((week) => [isoDay(week.start), week]))
  const releases = new Map(all.map((week) => [week, releaseWeek(week)]))
  return months.map((month) => {
    const weeks = monthWeeks(month).map((date) => byDate.get(isoDay(date))!)
    const includedWeeks = weeks.map((week) => ({ week: isoDay(week.start), state: executiveWeekAvailability(week, current, at) }))
    const complete = includedWeeks.every((week) => week.state === 'FROZEN')
    const unavailable = () => ({ value: null, state: 'UNAVAILABLE' as const })
    const metrics: ExecutiveSummary = complete ? summary(releaseRange(weeks, {}, releases)) : { employees: unavailable(), submission: unavailable(), completion: unavailable() }
    const names = new Map<string, string | null>()
    if (complete) for (const week of weeks) for (const [id, cohort] of week.businesses) {
      if (!names.has(id) || cohort.name !== null) names.set(id, cohort.name)
    }
    const businesses = [...names].map(([businessId, name]) => ({ businessId, name, metrics: summary(releaseRange(weeks, { businessId }, releases)) }))
      .sort((a, b) => compareLabels(a.name, b.name) || a.businessId.localeCompare(b.businessId))
    const weekly = complete ? [] : weeks.filter((_week, index) => includedWeeks[index].state === 'FROZEN')
      .map((week) => ({ week: isoDay(week.start), metrics: summary(releases.get(week)!.root) }))
    let csv = false
    if (complete) try { executiveReportCsv(month, metrics, businesses); csv = true } catch (error) { if (!(error instanceof CsvLimitFailure)) throw error }
    const scheduledAt = reportSchedule(month, monthEndDay).toISOString()
    // Clock instants and the digest have fixed encoded lengths. Include the full output envelope in the bound.
    const print = complete && executivePrintFits({ ...clock(at, at.toISOString(), []), month, scheduledAt, complete, capabilities: { csv, print: true, ppt: false },
      viewTag: `"${'0'.repeat(64)}"`, generatedAt: at.toISOString(), includedWeeks, metrics, businesses, weekly }, businesses.length)
    const canonical = { version: 'executive-month:1:release-week-v1', actorId, scope: 'EXECUTIVE_GROUP', month, monthEndDay,
      proof: weeks.map((week) => [isoDay(week.start), week.proof]), metrics, businesses }
    const entry: ExecutiveReportEntry = { month, scheduledAt, complete, capabilities: { csv, print, ppt: false },
      viewTag: complete && (csv || print) ? `"${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}"` : null }
    return { ...entry, metrics, businesses, weekly, includedWeeks, weeks }
  })
}
