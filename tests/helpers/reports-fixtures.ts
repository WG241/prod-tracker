import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../../server/auth/config.ts'
import { isoDay } from '../../server/data-model/calendar.ts'
import { monthWeeks, moveMonth } from '../../server/business-director/report-calendar.ts'
import { directorFixtures, frozenDirectorWeek } from './director-fixtures.ts'
import { historicalFixtures } from './historical-fixtures.ts'

export async function reportsFixtures(db: PrismaClient, config: AuthConfig) {
  const fixture = await directorFixtures(db, config)
  const known = new Set((await db.workWeek.findMany({ select: { startsOn: true } })).map((row) => isoDay(row.startsOn)))
  let month = '2000-01'
  while ([month, moveMonth(month, 1)].flatMap(monthWeeks).some((date) => known.has(isoDay(date)))) month = moveMonth(month, 2)
  const partial = moveMonth(month, 1), weeks: Awaited<ReturnType<typeof frozenDirectorWeek>>[] = []
  await historicalFixtures(async (tx) => {
    for (const [index, start] of monthWeeks(month).entries()) {
      weeks.push(await frozenDirectorWeek(tx, fixture, start, index === 0 ? { result: 'APPROVE', decisionBeforeClose: true, extraTasks: 26 }
        : index === 1 ? { result: 'APPROVE' } : index === 2 ? { blocked: true, parentId: weeks[0].taskId, seriesId: weeks[0].seriesId }
          : index === 3 ? { result: 'DECLINE', decisionBeforeClose: true } : {}))
    }
    for (const [index, start] of monthWeeks(partial).entries()) {
      if (index === 2) continue
      await frozenDirectorWeek(tx, fixture, start, index === 0 ? { result: 'APPROVE', decisionBeforeClose: true } : index === 1 ? { extraCorrupt: true } : { publication: false })
    }
  })
  return { ...fixture, month, partial, weeks }
}
