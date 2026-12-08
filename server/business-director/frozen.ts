import type { Prisma } from '../../src/generated/prisma/client.ts'
import { activeAt, assignmentForWeek, isoDay, watMidnight } from '../data-model/calendar.ts'
import { snapshotContext } from '../employee/history-evidence.ts'
import type { Protection } from '../employee/history-evidence.ts'
import { taskTextLimits, validTaskText } from '../employee/task-validation.ts'
import type { Tx } from './scope.ts'
import type { ReportingTask, ReportingWeek } from './reporting.ts'

const sourceInclude = { tracker: true, approvals: { orderBy: { attemptNumber: 'desc' as const }, include: { decision: true } } } satisfies Prisma.WeeklyTaskInclude
type Source = Prisma.WeeklyTaskGetPayload<{ include: typeof sourceInclude }>
type Saved = Prisma.HistoryTaskSnapshotGetPayload<{ include: { reviews: true } }>
const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime()

// Return only a status proven at close. A late decision may explain a source
// status change, but cannot supply a missing archived review attempt.
export function frozenTask(saved: Saved, source: Source | undefined, week: ReportingWeek): ReportingTask | null {
  const freeze = week.freezesAt
  if (!source || source.id !== saved.id || saved.historyWeekId === '' || source.ownerId !== saved.ownerId || source.tracker.userId !== saved.ownerId
    || source.tracker.weekId !== week.stored?.id || source.createdAt >= freeze || !same(source.createdAt, saved.createdAt)
    || source.deletedAt || !validTaskText(saved.title, taskTextLimits.title) || !validTaskText(saved.activity, taskTextLimits.activity)
    || saved.endsOn < saved.startsOn || saved.title !== source.title || saved.activity !== source.activity
    || !same(saved.startsOn, source.startsOn) || !same(saved.endsOn, source.endsOn)
    || saved.blockerReason !== source.blockerReason || saved.carryRequested !== source.carryRequested
    || saved.carriedFrom !== !!source.carriedFromId) return null
  if (source.approvals.some((review) => review.submittedAt >= freeze || review.submittedById !== source.ownerId)) return null
  const latest = saved.reviews.toSorted((a, b) => b.attemptNumber - a.attemptNumber)[0]
  const exact = source.approvals[0]
  if (saved.reviews.some((review) => review.submittedAt >= freeze)
    || (latest?.id ?? null) !== (exact?.id ?? null)) return null
  for (const review of saved.reviews) {
    const request = source.approvals.find((row) => row.id === review.id)
    if (!request || request.weeklyTaskId !== saved.id || request.attemptNumber !== review.attemptNumber || !same(request.submittedAt, review.submittedAt)) return null
    const decision = request.decision
    if (review.decidedAt && (!week.stored?.rosterCapturedAt || review.decidedAt > week.stored.rosterCapturedAt)) return null
    if (review.state === 'DECIDED' && (!decision || decision.decision !== review.decision || !same(decision.decidedAt, review.decidedAt)
      || decision.method !== review.method || decision.reason !== review.reason)) return null
    if (review.state === 'PENDING' && (review.decision !== null || review.decidedAt !== null || review.method !== null || review.reason !== null
      || (decision ? decision.decidedAt < freeze : request.state !== 'PENDING'))) return null
    if (review.state === 'WITHDRAWN' && (request.state !== 'WITHDRAWN' || decision || review.decision !== null || review.decidedAt !== null)) return null
    if (decision && (decision.decidedAt < request.submittedAt || request.state !== 'DECIDED')) return null
  }
  let status = saved.status
  const late = exact?.decision && exact.decision.decidedAt >= freeze ? exact.decision : null
  if (status === 'APPROVED' || status === 'DECLINED') {
    if (!latest || latest.state !== 'DECIDED' || !exact?.decision || (status === 'APPROVED' ? 'APPROVE' : 'DECLINE') !== exact.decision.decision) return null
    if (late) status = 'AWAITING_APPROVAL'
  } else if (status === 'AWAITING_APPROVAL') {
    if (!latest || latest.state !== 'PENDING' || (exact?.decision && !late)) return null
  }
  if (source.updatedAt >= freeze) {
    if (!late || status !== 'AWAITING_APPROVAL' || !same(source.updatedAt, late.decidedAt)
      || source.status !== (late.decision === 'APPROVE' ? 'APPROVED' : 'DECLINED')
      || source.revision !== saved.revision + (latest?.state === 'PENDING' ? 1 : 0)) return null
  } else if (source.status !== saved.status || source.revision !== saved.revision) return null
  return { id: saved.id, ownerId: saved.ownerId, seriesId: source.seriesId, carriedFromId: source.carriedFromId,
    title: saved.title, activity: saved.activity, startsOn: saved.startsOn, createdAt: saved.createdAt, reason: saved.blockerReason, endsOn: saved.endsOn, status }
}

export async function frozenReporting(tx: Tx, weeks: ReportingWeek[], businessId: string, proof: Protection, at: Date, personId?: string) {
  if (!weeks.length) return
  const weekIds = weeks.flatMap((week) => week.stored ? [week.stored.id] : [])
  const archives = await tx.historyWeekSnapshot.findMany({ where: { weekId: { in: weekIds } }, include: { _count: { select: { persons: true, tasks: true } } } })
  const audits = await tx.auditEvent.findMany({ where: { action: 'HISTORY_SNAPSHOT_PUBLISHED', targetType: 'HistoryWeekSnapshot', targetId: { in: archives.map((row) => row.id) } } })
  const first = new Date(Math.min(...weeks.map((week) => week.start.getTime())) - 3600000)
  const last = new Date(Math.max(...weeks.map((week) => week.freezesAt.getTime())))
  const candidates = await tx.user.findMany({ where: { id: personId, assignments: { some: { role: 'EMPLOYEE', businessId,
    effectiveFrom: { lt: last }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: first } }] } } },
    select: { id: true, accountStatus: true, createdAt: true, deactivatedAt: true, assignments: { orderBy: { effectiveFrom: 'asc' } } },
  })
  const persons = await tx.historyPersonSnapshot.findMany({ where: { userId: personId, historyWeekId: { in: archives.map((row) => row.id) },
    OR: [{ contextSnapshot: { path: ['businessId'], equals: businessId } }, { userId: { in: candidates.map((row) => row.id) } }] } })
  const assignments = await tx.employmentAssignment.findMany({ where: { id: { in: persons.map((row) => row.assignmentId) }, businessId } })
  const assignmentsById = new Map(assignments.map((row) => [row.id, row]))
  const authorized = persons.filter((row) => {
    const context = snapshotContext(row.contextSnapshot, row.userId)
    return context?.businessId === businessId && context.role === 'EMPLOYEE'
  })
  const ownersByArchive = new Map<string, string[]>()
  for (const row of authorized) {
    const owners = ownersByArchive.get(row.historyWeekId) ?? []
    owners.push(row.userId)
    ownersByArchive.set(row.historyWeekId, owners)
  }
  // Keep the owner and workweek paired. A transfer must not cause another
  // business's tasks in a different selected week to enter these reads.
  const savedTasks = await tx.historyTaskSnapshot.findMany({ where: { OR: [...ownersByArchive].map(([historyWeekId, owners]) => ({ historyWeekId, ownerId: { in: owners } })) }, include: { reviews: true } })
  const sources = await tx.weeklyTask.findMany({ where: { OR: archives.filter((archive) => ownersByArchive.has(archive.id))
    .map((archive) => ({ ownerId: { in: ownersByArchive.get(archive.id)! }, tracker: { weekId: archive.weekId } })) }, include: sourceInclude })
  const sourceById = new Map(sources.map((row) => [row.id, row]))
  for (const week of weeks) {
    const archive = archives.find((row) => row.weekId === week.stored?.id)
    if (!archive) {
      if (proof.valid && proof.settings?.trackingStartsOn && week.start < proof.settings.trackingStartsOn) week.availability = 'OUTSIDE_COVERAGE'
      continue
    }
    const published = audits.filter((row) => row.targetId === archive.id)
    const audit = published.length === 1 ? published[0] : null
    const after = audit?.after
    if (!same(archive.startsOn, week.start) || !same(archive.freezesAt, week.freezesAt) || !same(archive.capturedAt, week.stored!.rosterCapturedAt)
      || archive.capturedAt < week.freezesAt || archive.capturedAt > at || !after || typeof after !== 'object' || Array.isArray(after)
      || after.week !== isoDay(week.start) || after.capturedAt !== archive.capturedAt.toISOString()
      || after.people !== archive._count.persons || after.tasks !== archive._count.tasks || !same(audit!.createdAt, archive.capturedAt)) continue
    week.evidence = { kind: 'FROZEN', archiveId: archive.id, publicationId: audit!.id, incompleteOwners: new Set() }
    let valid = true
    const rows = persons.filter((row) => row.historyWeekId === archive.id)
    const scopedRows = new Set<string>()
    for (const row of rows) {
      const context = snapshotContext(row.contextSnapshot, row.userId)
      const candidate = candidates.find((person) => person.id === row.userId)
      const assignment = candidate && assignmentForWeek(candidate.assignments, week.start, week.freezesAt, at)
      const expectedHere = assignment?.role === 'EMPLOYEE' && assignment.businessId === businessId
        && activeAt(candidate!, new Date(week.freezesAt.getTime() - 1)) && assignment.effectiveFrom < week.freezesAt
        && (!assignment.effectiveTo || assignment.effectiveTo > watMidnight(week.start))
      if (!context) { if (expectedHere || (row.contextSnapshot && typeof row.contextSnapshot === 'object' && !Array.isArray(row.contextSnapshot) && row.contextSnapshot.businessId === businessId)) valid = false; continue }
      if (context.businessId !== businessId || context.role !== 'EMPLOYEE') { if (expectedHere) valid = false; continue }
      const recorded = assignmentsById.get(row.assignmentId)
      if (!Number.isInteger(row.expectedWorkingDaysSnapshot) || row.expectedWorkingDaysSnapshot < 0 || row.expectedWorkingDaysSnapshot > 5
        || !same(row.snapshotAt, archive.capturedAt) || !recorded || recorded.userId !== row.userId || recorded.role !== context.role
        || recorded.unitId !== context.unitId || recorded.managerId !== context.managerId || recorded.effectiveFrom >= week.freezesAt
        || (recorded.effectiveTo && recorded.effectiveTo <= watMidnight(week.start))) { valid = false; continue }
      scopedRows.add(row.userId)
      week.units.set(context.unitId!, context.unitName!)
      if (context.accountStatus !== 'ACTIVE') continue
      const days = row.expectedWorkingDaysSnapshot
      week.members.set(row.userId, { id: row.userId, name: context.displayName, unitId: context.unitId!, unitName: context.unitName!, days, fullLeave: days === 0 ? null : false,
        businessName: context.businessName!, managerName: context.managerName!, department: context.departmentLabel })
    }
    for (const candidate of candidates) {
      const assignment = assignmentForWeek(candidate.assignments, week.start, week.freezesAt, at)
      if (assignment?.role === 'EMPLOYEE' && assignment.businessId === businessId && assignment.effectiveFrom < week.freezesAt
        && (!assignment.effectiveTo || assignment.effectiveTo > watMidnight(week.start))
        && activeAt(candidate, new Date(week.freezesAt.getTime() - 1)) && !scopedRows.has(candidate.id)) valid = false
    }
    const tasks = savedTasks.filter((row) => row.historyWeekId === archive.id && scopedRows.has(row.ownerId))
    const ids = new Set(tasks.map((row) => row.id))
    for (const task of tasks) {
      const result = frozenTask(task, sourceById.get(task.id), week)
      if (!result) { valid = false; week.evidence.incompleteOwners.add(task.ownerId) }
      else if (week.members.has(task.ownerId)) week.tasks.push(result)
    }
    for (const source of sources) {
      if (source.tracker.weekId === week.stored!.id && scopedRows.has(source.ownerId)
        && (!source.deletedAt || source.deletedAt >= week.freezesAt) && !ids.has(source.id)) { valid = false; week.evidence.incompleteOwners.add(source.ownerId) }
    }
    if (valid) week.availability = 'FROZEN'
    // Individually proven rows remain readable. The week availability still
    // withholds Dashboard and Units aggregates when any required evidence fails.
  }
}
