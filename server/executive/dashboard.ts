import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { ExecutiveDashboard } from '../../src/features/executive/contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay } from '../data-model/calendar.ts'
import { page, period, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { executivePrincipal } from './scope.ts'
import { releaseRange, summary } from './release.ts'
import { executiveProjection } from './projection.ts'

export async function readExecutiveDashboard(db: PrismaClient, actor: Actor, url: string): Promise<ExecutiveDashboard> {
  return db.$transaction(async (tx) => {
    const { at, expiresAt, assignment } = await executivePrincipal(tx, actor)
    const params = selectors(url, ['week', 'from', 'to', 'businessPage', 'unitPage']), query = period(params, at)
    const businessPage = page(params, 'businessPage'), unitPage = page(params, 'unitPage')
    const { weeks, included, releases, businessRows, unitRows, availability, trend } = await executiveProjection(tx, query, at)
    return { ...clock(at, expiresAt.toISOString(), [...weeks.map((week) => week.freezesAt), ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]),
      currentWeekStart: isoDay(query.current), selection: query.selection, includedWeeks: query.included.map(isoDay),
      weeks: availability, metrics: summary(releaseRange(included, {}, releases)),
      businesses: slice(businessRows, businessPage), units: slice(unitRows, unitPage),
      trend: trend() }
  }, readBounds)
}
