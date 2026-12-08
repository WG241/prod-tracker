import type { ExecutiveReportEntry } from '../../src/features/executive/reports-contracts.ts'
import { eligibleMonths } from '../business-director/report-catalogue.ts'
import { currentMonth, monthWeeks, reportSchedule } from '../business-director/report-calendar.ts'
import type { Tx } from '../business-director/scope.ts'
import { isoDay, shiftDay, watMidnight } from '../data-model/calendar.ts'
import { EmployeeFailure, monday } from '../employee/calendar.ts'
import { protection } from '../employee/history-evidence.ts'
import { slice } from '../line-manager/reads.ts'
import { executiveReporting } from './reporting.ts'
import { executiveWeekAvailability } from './week-availability.ts'
import { projectExecutiveMonths } from './report-projection.ts'

export async function executiveReportCoverage(tx: Tx, at: Date) {
  const proof = await protection(tx), settings = proof.settings
  if (!settings || settings.timezone !== 'Africa/Lagos' || !Number.isInteger(settings.monthEndDay) || settings.monthEndDay < 1 || settings.monthEndDay > 28) throw new EmployeeFailure('SERVICE_UNAVAILABLE', 503)
  const tracking = proof.valid ? settings.trackingStartsOn : null
  const firstMonday = tracking ? shiftDay(tracking, (8 - tracking.getUTCDay()) % 7) : null
  let coverage = firstMonday ? isoDay(shiftDay(firstMonday, 4)).slice(0, 7) : null
  let after: Date | undefined
  for (;;) {
    const candidates = await tx.historyWeekSnapshot.findMany({ where: { startsOn: { ...(after ? { gt: after } : {}), ...(firstMonday ? { lt: firstMonday } : {}) }, freezesAt: { lte: at } }, select: { startsOn: true }, orderBy: { startsOn: 'asc' }, take: 16 })
    if (!candidates.length) break
    const weeks = await executiveReporting(tx, candidates.map((row) => row.startsOn), monday(at), at)
    const first = weeks.find((week) => executiveWeekAvailability(week, monday(at), at) === 'FROZEN')
    if (first) { coverage = isoDay(shiftDay(first.start, 4)).slice(0, 7); break }
    after = candidates.at(-1)!.startsOn
  }
  return { coverage, monthEndDay: settings.monthEndDay }
}
export async function authorizeExecutiveMonth(tx: Tx, month: string, at: Date) {
  const coverage = await executiveReportCoverage(tx, at)
  if (!coverage.coverage || month < coverage.coverage || month >= currentMonth(at)) throw new EmployeeFailure('NOT_FOUND', 404)
  const last = monthWeeks(month).at(-1)!, stored = await tx.workWeek.findUnique({ where: { startsOn: last }, select: { freezesAt: true } })
  if (reportSchedule(month, coverage.monthEndDay) > at || (stored?.freezesAt ?? watMidnight(shiftDay(last, 5))) > at) throw new EmployeeFailure('NOT_FOUND', 404)
  return coverage
}
export async function executiveReportCatalogue(tx: Tx, actorId: string, at: Date, requestedPage: number) {
  const coverage = await executiveReportCoverage(tx, at), eligible = await eligibleMonths(tx, coverage.coverage, coverage.monthEndDay, at)
  const selected = slice(eligible.months, requestedPage), entries = new Map<string, ExecutiveReportEntry>()
  const archived = new Set<string>()
  if (eligible.months.length) {
    let after: Date | undefined
    const first = monthWeeks(eligible.months.at(-1)!)[0], last = monthWeeks(eligible.months[0]).at(-1)!
    for (;;) {
      const rows = await tx.historyWeekSnapshot.findMany({ where: { startsOn: { gte: first, lte: last, ...(after ? { gt: after } : {}) } }, select: { startsOn: true }, orderBy: { startsOn: 'asc' }, take: 256 })
      rows.forEach((row) => archived.add(isoDay(row.startsOn)))
      if (rows.length < 256) break
      after = rows.at(-1)!.startsOn
    }
  }
  const hasArchives = (month: string) => monthWeeks(month).every((date) => archived.has(isoDay(date)))
  const load = async (months: string[]) => {
    const candidates = months.filter(hasArchives)
    // A missing archive proves incompleteness without loading unrelated rosters or task evidence.
    for (const month of months.filter((month) => !hasArchives(month))) entries.set(month, { month, scheduledAt: reportSchedule(month, coverage.monthEndDay).toISOString(), complete: false,
      viewTag: null, capabilities: { csv: false, print: false, ppt: false } })
    if (candidates.length) for (const { month, scheduledAt, complete, viewTag, capabilities } of await projectExecutiveMonths(tx, actorId, candidates, coverage.monthEndDay, at)) {
      entries.set(month, { month, scheduledAt, complete, viewTag, capabilities })
    }
  }
  for (let offset = 0; offset < selected.items.length; offset += 4) await load(selected.items.slice(offset, offset + 4))
  let latestComplete: ExecutiveReportEntry | null = null
  const possible = eligible.months.filter(hasArchives)
  for (let offset = 0; offset < possible.length && !latestComplete; offset += 4) {
    const batch = possible.slice(offset, offset + 4), missing = batch.filter((month) => !entries.has(month))
    if (missing.length) await load(missing)
    latestComplete = batch.map((month) => entries.get(month)!).find((entry) => entry.complete) ?? null
  }
  return { ...coverage, transitions: eligible.transitions, reports: { ...selected, items: selected.items.map((month) => entries.get(month)!) }, latestComplete }
}
