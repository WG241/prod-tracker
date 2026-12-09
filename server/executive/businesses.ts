import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { Actor } from '../auth/owner-write.ts'
import type { DirectorLabel, HierarchyRead } from '../../src/features/executive/hierarchy-contracts.ts'
import { isoDay } from '../data-model/calendar.ts'
import { EmployeeFailure } from '../employee/calendar.ts'
import { page, period, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { executivePrincipal } from './scope.ts'
import { executiveProjection } from './projection.ts'
import { releaseRange, summary } from './release.ts'
import { businessKey, groupKey, unitKey } from './cohorts.ts'
import type { GroupWeek } from './cohorts.ts'

function directoryComplete(weeks: GroupWeek[], key: string) {
  const applicable = weeks.filter((week) => week.state !== 'NOT_OPEN' && week.state !== 'OUTSIDE_COVERAGE')
  return (!weeks.length || applicable.length > 0) && applicable.every((week) => week.state === 'AVAILABLE' && !week.invalidMembership.has(key) && !week.incompleteDirectory?.has(key))
}
function directorLabel(weeks: GroupWeek[], businessId: string): DirectorLabel {
  const week = [...weeks].sort((a, b) => b.start.getTime() - a.start.getTime()).find((value) => value.state === 'AVAILABLE' && value.businesses.has(businessId))
  if (!week || week.missingDirectors?.has(businessId)) return { value: null, state: 'UNAVAILABLE' }
  const leaders = week.businesses.get(businessId)!.directors
  if (!leaders?.size) return { value: null, state: 'UNASSIGNED' }
  return leaders.size === 1 ? { value: [...leaders.values()][0], state: 'AVAILABLE' } : { value: null, state: 'UNAVAILABLE' }
}
export async function readExecutiveBusinesses(db: PrismaClient, actor: Actor, url: string, businessId?: string, unitId?: string): Promise<HierarchyRead> {
  return db.$transaction(async (tx) => {
    const { at, expiresAt, assignment } = await executivePrincipal(tx, actor)
    const params = selectors(url, ['week', 'from', 'to', ...(unitId ? [] : ['page'])]), query = period(params, at), requestedPage = page(params, 'page')
    const projection = await executiveProjection(tx, query, at)
    const { weeks, included, releases, businessRows, unitRows } = projection
    const base = { ...clock(at, expiresAt.toISOString(), [...weeks.map((week) => week.freezesAt), ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]), currentWeekStart: isoDay(query.current),
      selection: query.selection, includedWeeks: query.included.map(isoDay), weeks: projection.availability, directoryComplete: directoryComplete(included, businessId ? businessKey(businessId) : groupKey) }
    if (!businessId) {
      const businesses = slice(businessRows, requestedPage)
      return { ...base, kind: 'organisation', businesses: { ...businesses, items: businesses.items.map((business) => {
        const children = unitRows.filter((unit) => unit.businessId === business.businessId)
        return { businessId: business.businessId, name: business.name, director: directorLabel(included, business.businessId), employees: business.metrics.employees,
          unitCount: directoryComplete(included, businessKey(business.businessId)) ? children.length : null, units: slice(children, 1) }
      }) } }
    }
    const business = businessRows.find((value) => value.businessId === businessId)
    if (!business) throw new EmployeeFailure('NOT_FOUND', 404)
    const scoped = releaseRange(included, unitId ? { unitKey: unitKey(businessId, unitId) } : { businessId }, releases)
    if (!unitId) return { ...base, kind: 'business', businessId, name: business.name, director: directorLabel(included, businessId), metrics: { ...summary(scoped), leave: scoped.leave },
      units: slice(unitRows.filter((unit) => unit.businessId === businessId), requestedPage), trend: projection.trend({ businessId }) }
    const unit = unitRows.find((value) => value.businessId === businessId && value.unitId === unitId)
    if (!unit) throw new EmployeeFailure('NOT_FOUND', 404)
    return { ...base, kind: 'unit', businessId, businessName: business.name, unitId, name: unit.name,
      metrics: { ...summary(scoped), tasks: scoped.tasks, approved: scoped.approved, inProgress: scoped.inProgress, awaitingApproval: scoped.awaitingApproval, blockedOrDeclined: scoped.blockedOrDeclined },
      trend: projection.trend({ unitKey: unitKey(businessId, unitId) }) }
  }, readBounds)
}
