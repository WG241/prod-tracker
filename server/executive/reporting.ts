import type { Prisma } from '../../src/generated/prisma/client.ts'
import { activeAt, assignmentForWeek, expectedWorkingDays, isoDay, shiftDay, watMidnight } from '../data-model/calendar.ts'
import { weekProjection } from '../employee/calendar.ts'
import { protection, snapshotContext } from '../employee/history-evidence.ts'
import { frozenTask } from '../business-director/frozen.ts'
import type { ReportingWeek } from '../business-director/reporting.ts'
import type { Tx } from '../business-director/scope.ts'
import { effective } from '../line-manager/scope.ts'
import { addMember, addScope, addTask, emptyCohort, markInvalid, groupKey, businessKey } from './cohorts.ts'
import type { GroupWeek } from './cohorts.ts'

const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime()
const sourceInclude = { tracker: true, approvals: { orderBy: { attemptNumber: 'desc' as const }, include: { decision: true } } } satisfies Prisma.WeeklyTaskInclude
function director(week: GroupWeek, businessId: string, id: string, name: string) {
  const scope = week.businesses.get(businessId)
  if (scope) { scope.directors ??= new Map(); scope.directors.set(id, name) }
}
function missingDirectory(week: GroupWeek, businessId: string | null | undefined, isDirector: boolean) {
  week.incompleteDirectory ??= new Set(); week.incompleteDirectory.add(groupKey)
  if (businessId) {
    week.incompleteDirectory.add(businessKey(businessId))
    if (isDirector) { week.missingDirectors ??= new Set(); week.missingDirectors.add(businessId) }
  }
}

// One bounded set read for the group. Per-business HTTP reads or rounded-rate sums cannot preserve this scope.
export async function executiveReporting(tx: Tx, dates: Date[], current: Date, at: Date) {
  const proof = await protection(tx), settings = proof.settings
  if (!settings) throw new Error('SETTINGS_UNAVAILABLE')
  const stored = await tx.workWeek.findMany({ where: { startsOn: { in: dates } } })
  const byDate = new Map(stored.map((week) => [isoDay(week.startsOn), week]))
  const weeks = dates.map((start): GroupWeek => {
    const row = byDate.get(isoDay(start)), freezesAt = row?.freezesAt ?? new Date(weekProjection(start, null, settings, [], at, false).state.freezesAt)
    return { start, freezesAt, state: start > current ? 'NOT_OPEN' : start.getTime() === current.getTime() && freezesAt > at ? 'AVAILABLE' : 'UNAVAILABLE',
      root: emptyCohort('Workforce Group'), businesses: new Map(), units: new Map(), invalidMembership: new Set(), invalidPerformance: new Set() }
  })
  const live = weeks.find((week) => same(week.start, current) && week.state === 'AVAILABLE')
  if (live) {
    const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true, name: true } })
    const units = await tx.unit.findMany({ where: { archivedAt: null, business: { archivedAt: null } }, include: { business: true } })
    businesses.forEach((business) => addScope(live, business.id, business.name))
    units.forEach((unit) => addScope(live, unit.businessId, unit.business.name, unit.id, unit.name))
    const leaders = await tx.user.findMany({ where: { accountStatus: 'ACTIVE', assignments: { some: { ...effective(at), role: 'BUSINESS_DIRECTOR' } } }, include: { assignments: { where: effective(at), take: 2 } } })
    for (const leader of leaders) {
      const assignment = leader.assignments.length === 1 ? leader.assignments[0] : null
      if (assignment?.role === 'BUSINESS_DIRECTOR' && assignment.businessId) {
        const label = leader.name?.trim()
        if (label) director(live, assignment.businessId, leader.id, label)
        else missingDirectory(live, assignment.businessId, true)
      }
      else for (const item of leader.assignments) if (item.role === 'BUSINESS_DIRECTOR') missingDirectory(live, item.businessId, true)
    }
    const people = await tx.user.findMany({ where: { accountStatus: 'ACTIVE', assignments: { some: { ...effective(at), role: 'EMPLOYEE' } } },
      include: { assignments: { where: { effectiveFrom: { lt: live.freezesAt }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: watMidnight(current) } }] },
        include: { business: true, unit: true } }, leaves: { where: { createdAt: { lte: at }, startsOn: { lte: shiftDay(current, 4) }, OR: [{ cancelledAt: null }, { cancelledAt: { gt: at } }] } } } })
    for (const person of people) {
      const currentAssignments = person.assignments.filter((assignment) => assignment.effectiveFrom <= at && (!assignment.effectiveTo || assignment.effectiveTo > at))
      const assignment = currentAssignments.length === 1 ? currentAssignments[0] : null
      if (!assignment || assignment.role !== 'EMPLOYEE' || !assignment.business || assignment.business.archivedAt || !assignment.unit || assignment.unit.archivedAt || assignment.unit.businessId !== assignment.businessId) {
        for (const item of currentAssignments) markInvalid(live, item.businessId, item.unitId)
        continue
      }
      const days = expectedWorkingDays(person, person.assignments, person.leaves, current, live.freezesAt, at)
      const fullLeave = days === 0 && [0, 1, 2, 3, 4].every((offset) => person.leaves.some((leave) => leave.startsOn <= shiftDay(current, offset) && (leave.actualReturnOn ?? leave.expectedReturnOn) > shiftDay(current, offset)))
      addMember(live, { id: person.id, name: person.name?.trim() || 'Staff member', businessId: assignment.businessId!, businessName: assignment.business.name,
        unitId: assignment.unitId!, unitName: assignment.unit.name, days, fullLeave })
    }
    const row = byDate.get(isoDay(current))
    if (row && live.root.members.size) {
      const tasks = await tx.weeklyTask.findMany({ where: { tracker: { weekId: row.id }, ownerId: { in: [...live.root.members.keys()] }, deletedAt: null } })
      tasks.forEach((task) => addTask(live, { ...task, reason: task.blockerReason }))
    }
  }
  const closed = weeks.filter((week) => week.state === 'UNAVAILABLE' && week.freezesAt <= at)
  if (!closed.length) return weeks
  const archiveWeeks = closed.flatMap((week) => byDate.get(isoDay(week.start))?.id ?? [])
  const archives = await tx.historyWeekSnapshot.findMany({ where: { weekId: { in: archiveWeeks } }, include: { _count: { select: { persons: true, tasks: true } } } })
  const audits = await tx.auditEvent.findMany({ where: { action: 'HISTORY_SNAPSHOT_PUBLISHED', targetType: 'HistoryWeekSnapshot', targetId: { in: archives.map((row) => row.id) } } })
  const persons = await tx.historyPersonSnapshot.findMany({ where: { historyWeekId: { in: archives.map((row) => row.id) } } })
  const first = new Date(Math.min(...closed.map((week) => watMidnight(week.start).getTime()))), last = new Date(Math.max(...closed.map((week) => week.freezesAt.getTime())))
  const people = await tx.user.findMany({ where: { assignments: { some: {
    role: { in: ['EMPLOYEE', 'LINE_MANAGER', 'BUSINESS_DIRECTOR'] }, effectiveFrom: { lt: last }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: first } }] } } },
    include: { assignments: { orderBy: { effectiveFrom: 'asc' } } } })
  const candidateIds = new Set(people.map((person) => person.id)), extraIds = [...new Set(persons.map((person) => person.userId))].filter((id) => !candidateIds.has(id))
  for (let offset = 0; offset < extraIds.length; offset += 1000) people.push(...await tx.user.findMany({ where: { id: { in: extraIds.slice(offset, offset + 1000) } }, include: { assignments: { orderBy: { effectiveFrom: 'asc' } } } }))
  const peopleById = new Map(people.map((person) => [person.id, person]))
  const assignmentById = new Map(people.flatMap((person) => person.assignments).map((assignment) => [assignment.id, assignment]))
  for (const week of closed) {
    const row = byDate.get(isoDay(week.start)), archive = archives.find((value) => value.weekId === row?.id)
    if (!archive) { if (proof.valid && settings.trackingStartsOn && week.start < settings.trackingStartsOn) week.state = 'OUTSIDE_COVERAGE'; continue }
    const published = audits.filter((audit) => audit.targetId === archive.id), audit = published.length === 1 ? published[0] : null, after = audit?.after
    if (!same(archive.startsOn, week.start) || !same(archive.freezesAt, week.freezesAt) || !same(archive.capturedAt, row!.rosterCapturedAt)
      || archive.capturedAt < week.freezesAt || archive.capturedAt > at || !after || typeof after !== 'object' || Array.isArray(after)
      || after.week !== isoDay(week.start) || after.capturedAt !== archive.capturedAt.toISOString() || after.people !== archive._count.persons
      || after.tasks !== archive._count.tasks || !same(audit!.createdAt, archive.capturedAt)) continue
    week.state = 'AVAILABLE'
    week.proof = { archiveId: archive.id, publicationId: audit!.id, capturedAt: archive.capturedAt.toISOString() }
    const verified = new Set<string>()
    for (const saved of persons.filter((person) => person.historyWeekId === archive.id)) {
      const context = snapshotContext(saved.contextSnapshot, saved.userId), person = peopleById.get(saved.userId)
      const assignment = assignmentById.get(saved.assignmentId), expected = person && assignmentForWeek(person.assignments, week.start, week.freezesAt, at)
      if (!context || !person || !assignment || assignment.userId !== saved.userId || assignment.role !== context.role || assignment.businessId !== context.businessId
        || assignment.unitId !== context.unitId || assignment.managerId !== context.managerId || !same(saved.snapshotAt, archive.capturedAt)
        || expected?.id !== assignment.id || assignment.effectiveFrom >= week.freezesAt || (assignment.effectiveTo && assignment.effectiveTo <= watMidnight(week.start))) {
        if (expected?.role === 'BUSINESS_DIRECTOR') { missingDirectory(week, expected.businessId, true); continue }
        missingDirectory(week, expected?.businessId ?? assignment?.businessId, false)
        markInvalid(week, expected?.businessId ?? assignment?.businessId, expected?.unitId ?? assignment?.unitId)
        if (context?.businessId && context.businessId !== expected?.businessId) markInvalid(week, context.businessId, context.unitId)
        continue
      }
      verified.add(saved.userId)
      if (context.accountStatus !== 'ACTIVE') { if (activeAt(person, new Date(week.freezesAt.getTime() - 1))) markInvalid(week, context.businessId, context.unitId); continue }
      if (!['EMPLOYEE', 'LINE_MANAGER', 'BUSINESS_DIRECTOR'].includes(context.role)) continue
      if (!activeAt(person, new Date(week.freezesAt.getTime() - 1))) { markInvalid(week, context.businessId, context.unitId); continue }
      addScope(week, context.businessId!, context.businessName!, context.unitId, context.unitName)
      if (context.role === 'BUSINESS_DIRECTOR') director(week, context.businessId!, saved.userId, context.displayName)
      if (context.role !== 'EMPLOYEE') continue
      const days = saved.expectedWorkingDaysSnapshot
      const reliableDays = Number.isInteger(days) && days >= 0 && days <= 5
      if (!reliableDays) markInvalid(week, context.businessId, context.unitId, false)
      addMember(week, { id: saved.userId, name: context.displayName, businessId: context.businessId!, businessName: context.businessName!,
        unitId: context.unitId!, unitName: context.unitName!, days: reliableDays ? days : 0, fullLeave: reliableDays && days > 0 ? false : null })
    }
    for (const person of people) {
      const assignment = assignmentForWeek(person.assignments, week.start, week.freezesAt, at)
      if (assignment && ['LINE_MANAGER', 'BUSINESS_DIRECTOR'].includes(assignment.role) && activeAt(person, new Date(week.freezesAt.getTime() - 1))
        && assignment.effectiveFrom < week.freezesAt && !verified.has(person.id)) missingDirectory(week, assignment.businessId, assignment.role === 'BUSINESS_DIRECTOR')
      if (assignment?.role === 'EMPLOYEE' && activeAt(person, new Date(week.freezesAt.getTime() - 1))
        && assignment.effectiveFrom < week.freezesAt && (!assignment.effectiveTo || assignment.effectiveTo > watMidnight(week.start)) && !verified.has(person.id)) markInvalid(week, assignment.businessId, assignment.unitId)
    }
  }
  const usable = closed.filter((week) => week.state === 'AVAILABLE')
  const ids = usable.flatMap((week) => archives.find((archive) => archive.weekId === byDate.get(isoDay(week.start))?.id)!.id)
  const savedTasks = await tx.historyTaskSnapshot.findMany({ where: { historyWeekId: { in: ids } }, include: { reviews: true } })
  const pairs: { ownerId: { in: string[] }; tracker: { weekId: string } }[] = []
  for (const week of usable) {
    const owners = [...week.root.members.keys()]
    for (let offset = 0; offset < owners.length; offset += 1000) pairs.push({ ownerId: { in: owners.slice(offset, offset + 1000) }, tracker: { weekId: byDate.get(isoDay(week.start))!.id } })
  }
  const sources: Prisma.WeeklyTaskGetPayload<{ include: typeof sourceInclude }>[] = []
  for (let offset = 0; offset < pairs.length; offset += 8) sources.push(...await tx.weeklyTask.findMany({ where: { OR: pairs.slice(offset, offset + 8) }, include: sourceInclude }))
  const sourcesById = new Map(sources.map((task) => [task.id, task]))
  for (const week of usable) {
    const row = byDate.get(isoDay(week.start))!, archive = archives.find((value) => value.weekId === row.id)!
    const adapter: ReportingWeek = { start: week.start, stored: row, freezesAt: week.freezesAt, availability: 'FROZEN', members: week.root.members, tasks: [], units: new Map() }
    const tasks = savedTasks.filter((task) => task.historyWeekId === archive.id), capturedIds = new Set(tasks.map((task) => task.id))
    for (const saved of tasks) {
      const member = week.root.members.get(saved.ownerId)
      if (!member) continue
      const task = frozenTask(saved, sourcesById.get(saved.id), adapter)
      if (task) addTask(week, task)
      else markInvalid(week, member.businessId, member.unitId, false)
    }
    for (const source of sources) {
      const member = week.root.members.get(source.ownerId)
      if (member && source.tracker.weekId === row.id && (!source.deletedAt || source.deletedAt >= week.freezesAt) && !capturedIds.has(source.id)) markInvalid(week, member.businessId, member.unitId, false)
    }
  }
  return weeks
}
