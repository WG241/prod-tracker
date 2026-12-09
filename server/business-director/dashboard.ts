import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { DirectorDashboard } from '../../src/features/business-director/contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay, shiftDay } from '../data-model/calendar.ts'
import { page, period, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { directorReporting, metrics } from './reporting.ts'
import { directorBacklog, directorBlockers } from './attention.ts'

export function directorQuery(url: string, at: Date) {
  const query = selectors(url, ['week', 'from', 'to', 'unitPage', 'backlogPage', 'blockerPage'])
  const selected = period(query, at)
  const last = selected.included.at(-1)
  const trend: Date[] = []
  if (last) {
    const anchor = last > selected.current ? selected.current : last
    for (let i = 5; i >= 0; i--) {
      const date = shiftDay(anchor, -7 * i)
      if (date.getUTCFullYear() >= 1) trend.push(date)
    }
  }
  return { ...selected, trend, unitPage: page(query, 'unitPage'), backlogPage: page(query, 'backlogPage'), blockerPage: page(query, 'blockerPage') }
}

export async function readDirectorDashboard(db: PrismaClient, actor: Actor, url: string): Promise<DirectorDashboard> {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt, assignment } = await directorPrincipal(tx, actor)
    const query = directorQuery(url, at)
    const dates = [...new Map([...query.included, ...query.trend, ...query.included.map((date) => shiftDay(date, -7))]
      .filter((date) => date.getUTCFullYear() >= 1).map((date) => [isoDay(date), date])).values()]
    const { weeks, settings } = await directorReporting(tx, dates, query.current, business.id, at)
    const included = query.included.map((date) => weeks.get(isoDay(date))!)
    const directory = new Map<string, string>()
    for (const week of included) for (const [id, name] of week.units) directory.set(id, name)
    const units = [...directory].sort(([idA, nameA], [idB, nameB]) => nameA.trim().toLowerCase().localeCompare(nameB.trim().toLowerCase()) || idA.localeCompare(idB))
      .map(([unitId, name]) => { const values = metrics(included, unitId); return { unitId, name, submission: values.submission, completion: values.completion } })
    const backlog = await directorBacklog(tx, included, business.id, at, settings.overdueApprovalDays, query.selection)
    const transitions = [...included.map((week) => week.freezesAt), ...backlog.transitions, ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]
    return { ...clock(at, expiresAt.toISOString(), transitions), business: { id: business.id, name: business.name }, selection: query.selection,
      includedWeeks: query.included.map(isoDay), weeks: included.map((week) => ({ week: isoDay(week.start), availability: week.availability })),
      metrics: metrics(included), units: slice(units, query.unitPage),
      trend: query.trend.map((date) => { const week = isoDay(date); const value = metrics([weeks.get(week)!]); return { week, submission: value.submission, completion: value.completion } }),
      backlog: { ...slice(backlog.items, query.backlogPage), overdue: backlog.overdue, unavailable: backlog.unavailable },
      blockers: { ...slice(directorBlockers(included, weeks, at), query.blockerPage), unavailable: included.some((week) => week.availability === 'UNAVAILABLE') } }
  }, readBounds)
}
