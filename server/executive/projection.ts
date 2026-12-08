import type { Tx } from '../business-director/scope.ts'
import type { Cohort } from './cohorts.ts'
import { executiveReporting } from './reporting.ts'
import { releaseWeek, releaseRange, summary } from './release.ts'
import { isoDay, shiftDay } from '../data-model/calendar.ts'
import type { period } from '../line-manager/query.ts'

export const compareLabels = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase().localeCompare((b ?? '').trim().toLowerCase())
export async function executiveProjection(tx: Tx, query: ReturnType<typeof period>, at: Date) {
  const last = query.included.at(-1), trendDates: Date[] = []
  if (last) for (let index = 5; index >= 0; index--) {
    const date = shiftDay(last > query.current ? query.current : last, -7 * index)
    if (date.getUTCFullYear() >= 1) trendDates.push(date)
  }
  const dates = [...new Map([...query.included, ...trendDates].map((date) => [isoDay(date), date])).values()]
  const weeks = await executiveReporting(tx, dates, query.current, at), byDate = new Map(weeks.map((week) => [isoDay(week.start), week]))
  const included = query.included.map((date) => byDate.get(isoDay(date))!), releases = new Map(weeks.map((week) => [week, releaseWeek(week)]))
  const businesses = new Map<string, Cohort>(), units = new Map<string, Cohort>()
  for (const week of [...included].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    for (const [id, cohort] of week.businesses) businesses.set(id, cohort)
    for (const [key, cohort] of week.units) units.set(key, cohort)
  }
  const businessRows = [...businesses].map(([businessId, cohort]) => ({ businessId, name: cohort.name, metrics: summary(releaseRange(included, { businessId }, releases)) }))
    .sort((a, b) => compareLabels(a.name, b.name) || a.businessId.localeCompare(b.businessId))
  const unitRows = [...units].map(([key, cohort]) => ({ businessId: cohort.businessId!, unitId: cohort.unitId!, name: cohort.name,
    businessName: businesses.get(cohort.businessId!)?.name ?? null, metrics: summary(releaseRange(included, { unitKey: key }, releases)) }))
    .sort((a, b) => compareLabels(a.businessName, b.businessName) || compareLabels(a.name, b.name) || a.businessId.localeCompare(b.businessId) || a.unitId.localeCompare(b.unitId))
  const availability = included.map((week) => ({ week: isoDay(week.start), state: Object.values(summary(releases.get(week)!.root)).some((value) => value.state === 'UNAVAILABLE') ? 'UNAVAILABLE' as const : week.state }))
  const trend = (scope: { businessId?: string; unitKey?: string } = {}) => trendDates.map((date) => {
    const week = byDate.get(isoDay(date))!, values = releaseRange([week], scope, releases)
    return { week: isoDay(date), submission: values.submission, completion: values.completion }
  })
  return { weeks, included, releases, businesses, units, businessRows, unitRows, availability, trend }
}
