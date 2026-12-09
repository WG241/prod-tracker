import type { ReportEntry } from '../../src/features/business-director/reports-contracts.ts'
import { isoDay, shiftDay, watMidnight } from '../data-model/calendar.ts'
import { EmployeeFailure, monday } from '../employee/calendar.ts'
import { protection } from '../employee/history-evidence.ts'
import { slice } from '../line-manager/reads.ts'
import { directorReporting } from './reporting.ts'
import { currentMonth, monthWeeks, moveMonth, reportSchedule } from './report-calendar.ts'
import { projectReportMonths } from './report-projection.ts'
import type { Tx } from './scope.ts'

export async function reportCoverage(tx: Tx, businessId: string, at: Date) {
  const proof = await protection(tx), settings = proof.settings
  if (!settings || settings.timezone !== 'Africa/Lagos' || !Number.isInteger(settings.monthEndDay) || settings.monthEndDay < 1 || settings.monthEndDay > 28) throw new EmployeeFailure('SERVICE_UNAVAILABLE', 503)
  const tracking = proof.valid ? settings.trackingStartsOn : null
  const firstMonday = tracking ? shiftDay(tracking, (8 - tracking.getUTCDay()) % 7) : null
  let coverage = firstMonday ? isoDay(shiftDay(firstMonday, 4)).slice(0, 7) : null
  // A publication date alone is not proof of usable reporting coverage.
  let after: Date | undefined
  for (;;) {
    const candidates = await tx.historyWeekSnapshot.findMany({ where: { startsOn: { ...(after ? { gt: after } : {}), ...(firstMonday ? { lt: firstMonday } : {}) }, freezesAt: { lte: at } },
      select: { startsOn: true }, orderBy: { startsOn: 'asc' }, take: 16 })
    if (!candidates.length) break
    const projection = await directorReporting(tx, candidates.map((row) => row.startsOn), monday(at), businessId, at, undefined, true)
    const first = candidates.find((row) => projection.weeks.get(isoDay(row.startsOn))?.availability === 'FROZEN')
    if (first) { coverage = isoDay(shiftDay(first.startsOn, 4)).slice(0, 7); break }
    after = candidates.at(-1)!.startsOn
  }
  return { coverage, monthEndDay: settings.monthEndDay }
}

export async function eligibleMonths(tx: Tx, coverage: string | null, monthEndDay: number, at: Date) {
  const candidates: string[] = [], transitions: Date[] = []
  if (coverage) for (let month = coverage; month < currentMonth(at); month = moveMonth(month, 1)) candidates.push(month)
  const eligible: string[] = []
  // Last-week cutoffs are lightweight metadata. Archive payloads are loaded only after page selection.
  for (let offset = 0; offset < candidates.length; offset += 256) {
    const batch = candidates.slice(offset, offset + 256), lastWeeks = batch.map((month) => monthWeeks(month).at(-1)!)
    const stored = await tx.workWeek.findMany({ where: { startsOn: { in: lastWeeks } }, select: { startsOn: true, freezesAt: true } })
    const cutoffs = new Map(stored.map((row) => [isoDay(row.startsOn), row.freezesAt]))
    batch.forEach((month, index) => {
      const scheduled = reportSchedule(month, monthEndDay), freeze = cutoffs.get(isoDay(lastWeeks[index])) ?? watMidnight(shiftDay(lastWeeks[index], 5))
      if (scheduled <= at && freeze <= at) eligible.push(month)
      else { transitions.push(scheduled, freeze) }
    })
  }
  transitions.push(reportSchedule(currentMonth(at), monthEndDay))
  return { months: eligible.reverse(), transitions }
}

export async function reportCatalogue(tx: Tx, actorId: string, businessId: string, at: Date, requestedPage: number) {
  const coverage = await reportCoverage(tx, businessId, at)
  const eligible = await eligibleMonths(tx, coverage.coverage, coverage.monthEndDay, at)
  const selected = slice(eligible.months, requestedPage), entries = new Map<string, ReportEntry>()
  for (let offset = 0; offset < selected.items.length; offset += 4) {
    for (const { weeks: _weeks, ...entry } of await projectReportMonths(tx, actorId, businessId, selected.items.slice(offset, offset + 4), coverage.monthEndDay, at)) entries.set(entry.month, entry)
  }
  let latestComplete: ReportEntry | null = null
  // Search lightweight archive dates first, so sparse old history does not cause roster/task reads for every empty month.
  const archived = new Set<string>()
  if (eligible.months.length) {
    let after: Date | undefined
    const first = monthWeeks(eligible.months.at(-1)!)[0], last = monthWeeks(eligible.months[0]).at(-1)!
    for (;;) {
      const rows = await tx.historyWeekSnapshot.findMany({ where: { startsOn: { gte: first, lte: last, ...(after ? { gt: after } : {}) } },
        select: { startsOn: true }, orderBy: { startsOn: 'asc' }, take: 256 })
      rows.forEach((row) => archived.add(isoDay(row.startsOn)))
      if (rows.length < 256) break
      after = rows.at(-1)!.startsOn
    }
  }
  const possible = eligible.months.filter((month) => monthWeeks(month).every((date) => archived.has(isoDay(date))))
  for (let offset = 0; offset < possible.length && !latestComplete; offset += 4) {
    const batch = possible.slice(offset, offset + 4), missing = batch.filter((month) => !entries.has(month))
    if (missing.length) for (const { weeks: _weeks, ...entry } of await projectReportMonths(tx, actorId, businessId, missing, coverage.monthEndDay, at)) entries.set(entry.month, entry)
    latestComplete = batch.map((month) => entries.get(month)!).find((entry) => entry.complete) ?? null
  }
  return { ...coverage, transitions: eligible.transitions, reports: { ...selected, items: selected.items.map((month) => entries.get(month)!) }, latestComplete }
}

export async function authorizeReportMonth(tx: Tx, businessId: string, month: string, at: Date) {
  const coverage = await reportCoverage(tx, businessId, at)
  if (!coverage.coverage || month < coverage.coverage || month >= currentMonth(at)) throw new EmployeeFailure('NOT_FOUND', 404)
  const weeks = monthWeeks(month), last = weeks.at(-1)!
  const stored = await tx.workWeek.findUnique({ where: { startsOn: last }, select: { freezesAt: true } })
  if (reportSchedule(month, coverage.monthEndDay) > at || (stored?.freezesAt ?? watMidnight(shiftDay(last, 5))) > at) throw new EmployeeFailure('NOT_FOUND', 404)
  return coverage
}
