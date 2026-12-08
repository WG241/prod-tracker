import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../../server/auth/config.ts'
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { directorFixtures, frozenDirectorWeek } from './director-fixtures.ts'
import { historicalFixtures } from './historical-fixtures.ts'

export async function recordsFixtures(db: PrismaClient, config: AuthConfig, unsafeLabels = false) {
  const fixture = await directorFixtures(db, config)
  const personKeys = ['owner', 'missing', 'full', 'partial', 'cancelled']
  await historicalFixtures(async (tx) => {
    for (let index = 0; index < 26; index++) {
      const key = `row${index}`, id = `f23-${fixture.tag}-${key}`, name = unsafeLabels && index === 0 ? '=SUM(1,1)' : `Record employee ${String(index).padStart(2, '0')} ${fixture.tag}`
      const user = await tx.user.create({ data: { id, email: `${id}@example.invalid`, name, accountStatus: 'ACTIVE', createdAt: day('1990-01-01'), updatedAt: day('1990-01-01') } })
      const assignment = await tx.employmentAssignment.create({ data: { userId: id, role: 'EMPLOYEE', businessId: fixture.business.id,
        unitId: fixture.unit.id, managerId: fixture.people.get('manager')!.id, effectiveFrom: day('1990-01-01'), createdAt: day('1990-01-01') } })
      fixture.people.set(key, { id, name, email: user.email, assignmentId: assignment.id })
      personKeys.push(key)
    }
  })
  let start = day('2001-01-01')
  const known = new Set((await db.workWeek.findMany({ select: { startsOn: true } })).map((row) => isoDay(row.startsOn)))
  while ([0, 7, 14, 21, 28, 35, 42].some((offset) => known.has(isoDay(shiftDay(start, offset))))) start = shiftDay(start, 56)
  const weeks = await historicalFixtures(async (tx) => ({
    complete: await frozenDirectorWeek(tx, fixture, start, { result: 'APPROVE', decisionBeforeClose: true, extraTasks: 26, personKeys }),
    blocked: await frozenDirectorWeek(tx, fixture, shiftDay(start, 7), { blocked: true, personKeys }),
    lateApprove: await frozenDirectorWeek(tx, fixture, shiftDay(start, 14), { result: 'APPROVE', personKeys }),
    lateDecline: await frozenDirectorWeek(tx, fixture, shiftDay(start, 21), { result: 'DECLINE', personKeys }),
    partial: await frozenDirectorWeek(tx, fixture, shiftDay(start, 28), { extraCorrupt: true, personKeys }),
    missing: await frozenDirectorWeek(tx, fixture, shiftDay(start, 35), { publication: false, personKeys }),
    pendingAfter: await frozenDirectorWeek(tx, fixture, shiftDay(start, 42), { personKeys }),
  }))
  return { ...fixture, weeks }
}
