import { createHash } from 'node:crypto'
import type { BusinessRecord, RecordsState, RecordsAvailability } from '../../src/features/executive/records-contracts.ts'
import { figureText } from '../../src/features/executive/contracts.ts'
import type { Tx } from '../business-director/scope.ts'
import { isoDay } from '../data-model/calendar.ts'
import { csvLimits, CsvLimitFailure, writeCsv } from '../exports/csv.ts'
import { executiveWeekAvailability } from './week-availability.ts'
import { executiveReporting } from './reporting.ts'
import { releaseWeek, summary } from './release.ts'
import { compareLabels } from './projection.ts'
import type { executiveRecordsQuery } from './records-query.ts'

export async function executiveRecordsProjection(tx: Tx, query: ReturnType<typeof executiveRecordsQuery>, at: Date) {
  const weeks = await executiveReporting(tx, query.included, query.current, at)
  const releases = new Map(weeks.map((week) => [week, releaseWeek(week)]))
  const availability = weeks.map((week): { week: string; state: RecordsAvailability } => {
    return { week: isoDay(week.start), state: executiveWeekAvailability(week, query.current, at) }
  })
  const state: RecordsState = !weeks.length ? 'EMPTY_PERIOD' : availability.every((week) => week.state === 'FROZEN') ? 'COMPLETE' : 'INCOMPLETE'
  const choices = new Map<string, { businessId: string; name: string | null }>(), rows: BusinessRecord[] = []
  for (const week of [...weeks].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    if (!week.proof || week.freezesAt > at) continue
    for (const [businessId, cohort] of week.businesses) {
      if (!choices.has(businessId) || cohort.name !== null) choices.set(businessId, { businessId, name: cohort.name })
      if (!query.businessId || query.businessId === businessId) rows.push({ week: isoDay(week.start), businessId, name: cohort.name, metrics: summary(releases.get(week)!.businesses.get(businessId)!) })
    }
  }
  rows.sort((a, b) => b.week.localeCompare(a.week) || compareLabels(a.name, b.name) || a.businessId.localeCompare(b.businessId))
  const businesses = [...choices.values()].sort((a, b) => compareLabels(a.name, b.name) || a.businessId.localeCompare(b.businessId))
  // Weeks, releases and publication proof remain private for the later monthly projection.
  return { weeks, releases, availability, state, businesses, rows }
}
export function executiveRecordsViewTag(actorId: string, query: ReturnType<typeof executiveRecordsQuery>, projection: Awaited<ReturnType<typeof executiveRecordsProjection>>) {
  const canonical = { version: 'executive-records:1', actorId, scope: 'EXECUTIVE_GROUP', selection: query.selection, businessId: query.businessId,
    order: 'week-desc,name-fold-asc,id-asc', proof: [...projection.weeks].sort((a, b) => b.start.getTime() - a.start.getTime()).map((week) => [isoDay(week.start), week.proof]), rows: projection.rows }
  return `"${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}"`
}
export function executiveRecordsCsv(rows: BusinessRecord[]) {
  if (rows.length > csvLimits.rows) throw new CsvLimitFailure()
  return writeCsv(['Week starting', 'Business', 'Employees', 'Submission rate', 'Completion rate'], rows.map((row) =>
    [row.week, row.name ?? 'Unavailable', figureText(row.metrics.employees), figureText(row.metrics.submission, true), figureText(row.metrics.completion, true)]))
}
