import { createHash } from 'node:crypto'
import type { ReportEntry, ReportTask } from '../../src/features/business-director/reports-contracts.ts'
import { isoDay } from '../data-model/calendar.ts'
import { monday } from '../employee/calendar.ts'
import { directorReporting, metrics } from './reporting.ts'
import type { ReportingWeek } from './reporting.ts'
import type { Tx } from './scope.ts'
import { monthWeeks, reportSchedule } from './report-calendar.ts'

export function reportEntry(actorId: string, businessId: string, month: string, monthEndDay: number, weeks: ReportingWeek[]): ReportEntry {
  const complete = weeks.every((week) => week.availability === 'FROZEN')
  const canonical = { version: 1, projection: 'friday-month:weighted-week-v1', actorId, businessId, month, monthEndDay,
    archives: weeks.map((week) => [isoDay(week.start), week.evidence?.archiveId, week.evidence?.publicationId]) }
  return { month, scheduledAt: reportSchedule(month, monthEndDay).toISOString(), complete,
    viewTag: complete ? `"${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}"` : null,
    capabilities: { csv: complete, print: complete, ppt: false } }
}

export async function projectReportMonths(tx: Tx, actorId: string, businessId: string, months: string[], monthEndDay: number, at: Date) {
  const dates = months.flatMap(monthWeeks)
  const reporting = await directorReporting(tx, dates, monday(at), businessId, at, undefined, true)
  return months.map((month) => {
    const weeks = monthWeeks(month).map((date) => reporting.weeks.get(isoDay(date))!)
    return { ...reportEntry(actorId, businessId, month, monthEndDay, weeks), weeks }
  })
}

export async function reportRows(tx: Tx, weeks: ReportingWeek[]): Promise<ReportTask[]> {
  const rows: (ReportTask & { createdAt: number })[] = []
  // A partially verified week contributes no figures or task rows to a monthly report.
  for (const week of weeks.filter((value) => value.availability === 'FROZEN')) {
    const eligible = week.tasks.filter((task) => task.status !== 'CANCELLED' && (week.members.get(task.ownerId)?.days ?? 0) > 0)
    for (let offset = 0; offset < eligible.length; offset += 256) {
      const batch = eligible.slice(offset, offset + 256)
      const captures = await tx.historyTaskSnapshot.findMany({ where: { historyWeekId: week.evidence!.archiveId!, id: { in: batch.map((task) => task.id) } },
        include: { reviews: { where: { submittedAt: { lt: week.freezesAt } }, orderBy: { attemptNumber: 'desc' }, take: 1 } } })
      const byId = new Map(captures.map((task) => [task.id, task]))
      for (const task of batch) {
        const member = week.members.get(task.ownerId)!, saved = byId.get(task.id)!, review = saved.reviews[0]
        const reason = task.status === 'DECLINED' && review?.state === 'DECIDED' && review.decision === 'DECLINE'
          && review.decidedAt && review.decidedAt < week.freezesAt ? review.reason
          : ['BLOCKED', 'ON_HOLD'].includes(task.status) ? saved.blockerReason : null
        rows.push({ id: task.id, week: isoDay(week.start), employee: member.name, unit: member.unitName,
          manager: member.managerName ?? 'Unavailable', title: task.title, activity: task.activity, startsOn: isoDay(task.startsOn), endsOn: isoDay(task.endsOn),
          status: task.status, reason, carried: saved.carriedFrom, createdAt: task.createdAt.getTime() })
      }
    }
  }
  return rows.sort((a, b) => b.week.localeCompare(a.week) || a.employee.trim().toLowerCase().localeCompare(b.employee.trim().toLowerCase())
    || a.startsOn.localeCompare(b.startsOn) || a.createdAt - b.createdAt || a.id.localeCompare(b.id)).map(({ createdAt: _createdAt, ...row }) => row)
}
export function reportMetrics(weeks: ReportingWeek[]) {
  const verified = weeks.filter((week) => week.availability === 'FROZEN')
  return verified.length ? metrics(verified) : metrics([{ ...weeks[0], availability: 'UNAVAILABLE' }])
}
