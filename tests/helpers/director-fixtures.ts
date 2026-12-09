import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient, TaskStatus } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../../server/auth/config.ts'
import { provision } from '../../server/auth/provision.ts'
import { day, isoDay, shiftDay, watMidnight } from '../../server/data-model/calendar.ts'
import { databaseClock } from '../../server/db.ts'
import { monday } from '../../server/employee/calendar.ts'
import { ensureWeek } from '../../server/employee/write-context.ts'
import { historicalFixtures } from './historical-fixtures.ts'

export async function directorFixtures(db: PrismaClient, config: AuthConfig) {
  const password = process.env.LOCAL_AUTH_TEST_PASSWORD
  assert.ok(password)
  const tag = randomUUID().slice(0, 8)
  const old = day('1990-01-01')
  const fixture = await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx), start = monday(at)
    const business = await tx.business.create({ data: { name: `Director business ${tag}` } })
    const other = await tx.business.create({ data: { name: `Outside business ${tag}` } })
    const emptyBusiness = await tx.business.create({ data: { name: `Empty business ${tag}` } })
    const unit = await tx.unit.create({ data: { businessId: business.id, name: `Recruitment ${tag}` } })
    const empty = await tx.unit.create({ data: { businessId: business.id, name: `Assessment ${tag}` } })
    const outside = await tx.unit.create({ data: { businessId: other.id, name: `Outside unit ${tag}` } })
    const people = new Map<string, { id: string; email: string; name: string; assignmentId: string }>()
    for (const key of ['director', 'manager', 'owner', 'missing', 'full', 'partial', 'cancelled', 'otherDirector', 'otherManager', 'outsider', 'emptyDirector']) {
      const foreign = key.startsWith('other') || key === 'outsider'
      const role = key.toLowerCase().includes('director') ? 'BUSINESS_DIRECTOR' : key.toLowerCase().includes('manager') ? 'LINE_MANAGER' : 'EMPLOYEE'
      const id = `f21-${key}-${tag}`, email = `${id.toLowerCase()}@example.invalid`, name = `Director fixture ${key} ${tag}`
      await tx.user.create({ data: { id, email, name, accountStatus: 'ACTIVE', createdAt: old, updatedAt: old } })
      const assignment = await tx.employmentAssignment.create({ data: { userId: id, role, businessId: key === 'emptyDirector' ? emptyBusiness.id : foreign ? other.id : business.id,
        unitId: role === 'BUSINESS_DIRECTOR' ? null : foreign ? outside.id : unit.id,
        managerId: role === 'EMPLOYEE' ? `f21-${foreign ? 'otherManager' : 'manager'}-${tag}` : null, effectiveFrom: old, createdAt: old } })
      people.set(key, { id, email, name, assignmentId: assignment.id })
    }
    await tx.leaveRecord.create({ data: { userId: people.get('full')!.id, startsOn: start, expectedReturnOn: shiftDay(start, 5), createdAt: old } })
    await tx.leaveRecord.create({ data: { userId: people.get('partial')!.id, startsOn: start, expectedReturnOn: shiftDay(start, 3), createdAt: old } })
    const week = await ensureWeek(tx, start)
    assert.ok(week.freezesAt > at, 'Director browser fixture requires the open current workweek')
    const context = (key: string) => {
      const person = people.get(key)!
      return { version: 1, userId: person.id, displayName: person.name, role: 'EMPLOYEE', accountStatus: 'ACTIVE', businessId: business.id,
        businessName: business.name, unitId: unit.id, unitName: unit.name, managerId: people.get('manager')!.id, managerName: people.get('manager')!.name, departmentLabel: null }
    }
    const trackers = new Map<string, string>()
    async function task(key: string, status: TaskStatus, title: string) {
      const owner = people.get(key)!
      let trackerId = trackers.get(key)
      if (!trackerId) {
        trackerId = (await tx.weeklyTracker.create({ data: { userId: owner.id, weekId: week.id, assignmentId: owner.assignmentId, contextSnapshot: context(key) } })).id
        trackers.set(key, trackerId)
      }
      const series = await tx.taskSeries.create({ data: { ownerId: owner.id } })
      return tx.weeklyTask.create({ data: { trackerId, seriesId: series.id, ownerId: owner.id, status, title,
        activity: 'A'.repeat(4001), startsOn: start, endsOn: start, blockerReason: status === 'BLOCKED' ? 'Waiting for client data.' : null } })
    }
    const approved = await task('owner', 'APPROVED', `Approved delivery ${tag}`)
    const pending = await task('owner', 'AWAITING_APPROVAL', `Pending delivery ${tag}`)
    const blocker = await task('owner', 'BLOCKED', `Blocked delivery ${tag}`)
    await task('owner', 'IN_PROGRESS', 'Work in progress')
    await task('owner', 'CANCELLED', 'Cancelled owner task')
    await task('partial', 'CANCELLED', 'Partial leave participation')
    await task('cancelled', 'CANCELLED', 'Cancelled only participation')
    const requestFor = async (row: typeof pending, decided: boolean) => {
      const submittedAt = new Date(at.getTime() - (decided ? 1 : 4) * 86400000)
      const request = await tx.approvalRequest.create({ data: { weeklyTaskId: row.id, submittedById: row.ownerId,
        submissionAssignmentId: people.get('owner')!.assignmentId, assignedManagerId: people.get('manager')!.id, attemptNumber: 1,
        submittedAt, state: decided ? 'DECIDED' : 'PENDING', submissionSnapshot: { version: 1, ownerId: row.ownerId, ownerDisplayName: people.get('owner')!.name,
          title: row.title, activity: row.activity, startsOn: isoDay(start), endsOn: isoDay(start), weekStartsOn: isoDay(start), status: 'AWAITING_APPROVAL' } } })
      if (decided) await tx.approvalDecision.create({ data: { requestId: request.id, actorId: people.get('manager')!.id, method: 'HUMAN', decision: 'APPROVE', decidedAt: at } })
      return request.id
    }
    await requestFor(approved, true)
    const requestId = await requestFor(pending, false)
    return { business, other, emptyBusiness, unit, empty, outside, people, week: isoDay(start), weekId: week.id, requestId, pendingId: pending.id,
      blockerId: blocker.id, blockerTitle: blocker.title, tag }
  })
  for (const key of ['director', 'otherDirector', 'emptyDirector', 'manager', 'owner']) await provision(db, config, fixture.people.get(key)!.id, password)
  return { ...fixture, password }
}
export type DirectorFixture = Awaited<ReturnType<typeof directorFixtures>>

export async function frozenDirectorWeek(tx: Prisma.TransactionClient, fixture: DirectorFixture, start: Date,
  { publication = true, result = 'PENDING', malformed = false, zero = true, empty = false, blocked = false, parentId = null, seriesId = null, decisionBeforeClose = false, comments = false, extraCorrupt = false, extraTasks = 0, personKeys = ['owner', 'missing', 'full', 'partial', 'cancelled'] }:
  { publication?: boolean; result?: 'PENDING' | 'APPROVE' | 'DECLINE'; malformed?: boolean; zero?: boolean; empty?: boolean; blocked?: boolean; parentId?: string | null; seriesId?: string | null; decisionBeforeClose?: boolean; comments?: boolean; extraCorrupt?: boolean; extraTasks?: number; personKeys?: string[] } = {}) {
  const freeze = watMidnight(shiftDay(start, 5)), capturedAt = shiftDay(freeze, 2)
  const week = await tx.workWeek.create({ data: { startsOn: start, planningLocksAt: watMidnight(shiftDay(start, 1)), freezesAt: freeze } })
  const owner = fixture.people.get('owner')!, manager = fixture.people.get('manager')!
  const context = (key: string) => {
    const person = fixture.people.get(key)!
    return { version: 1, userId: person.id, displayName: person.name, role: 'EMPLOYEE', accountStatus: 'ACTIVE', businessId: fixture.business.id,
      businessName: fixture.business.name, unitId: fixture.unit.id, unitName: fixture.unit.name, managerId: manager.id, managerName: manager.name, departmentLabel: null }
  }
  const archive = await tx.historyWeekSnapshot.create({ data: { weekId: week.id, startsOn: start, freezesAt: freeze, capturedAt } })
  let taskId = '', requestId = '', lineageSeries = seriesId
  const people = empty ? [] : personKeys
  for (const key of people) {
    const person = fixture.people.get(key)!
    await tx.historyPersonSnapshot.create({ data: { historyWeekId: archive.id, userId: person.id, assignmentId: person.assignmentId,
      contextSnapshot: context(key), expectedWorkingDaysSnapshot: key === 'full' && zero ? 0 : 5, snapshotAt: capturedAt } })
  }
  if (!empty) {
    const tracker = await tx.weeklyTracker.create({ data: { weekId: week.id, userId: owner.id, assignmentId: owner.assignmentId, contextSnapshot: context('owner'),
      expectedWorkingDaysSnapshot: 5, snapshotAt: capturedAt, createdAt: start, updatedAt: start } })
    const series = seriesId ?? (await tx.taskSeries.create({ data: { ownerId: owner.id } })).id
    lineageSeries = series
    const status = blocked || parentId ? 'BLOCKED' : result === 'PENDING' ? 'AWAITING_APPROVAL' : result === 'APPROVE' ? 'APPROVED' : 'DECLINED'
    const decidedAt = decisionBeforeClose ? new Date(freeze.getTime() - 3600000) : shiftDay(freeze, 1)
    const task = await tx.weeklyTask.create({ data: { ownerId: owner.id, trackerId: tracker.id, seriesId: series, carriedFromId: parentId,
      title: `Frozen delivery ${fixture.tag}`, activity: 'Frozen work', startsOn: start, endsOn: start, status,
      blockerReason: blocked || parentId ? 'Still waiting on the client.' : null,
      createdAt: start, updatedAt: result === 'PENDING' || parentId ? start : decidedAt, revision: result === 'PENDING' ? 0 : 1 } })
    taskId = task.id
    await tx.historyTaskSnapshot.create({ data: { id: task.id, historyWeekId: archive.id, ownerId: owner.id, ownerName: owner.name,
      title: task.title, activity: task.activity, startsOn: start, endsOn: start, status: task.status, blockerReason: task.blockerReason,
      carryRequested: false, carriedFrom: !!parentId, createdAt: start, revision: task.revision } })
    if (!blocked && !parentId) {
      const request = await tx.approvalRequest.create({ data: { weeklyTaskId: task.id, submittedById: owner.id, submissionAssignmentId: owner.assignmentId,
        assignedManagerId: manager.id, attemptNumber: 1, submittedAt: start, state: result === 'PENDING' ? 'PENDING' : 'DECIDED',
        submissionSnapshot: { version: 1, ownerId: owner.id, ownerDisplayName: owner.name, title: task.title, activity: task.activity,
          startsOn: isoDay(start), endsOn: isoDay(start), weekStartsOn: isoDay(start), status: 'AWAITING_APPROVAL' } } })
      requestId = request.id
      const reason = result === 'DECLINE' ? 'Please supply the missing delivery evidence.' : null
      if (result !== 'PENDING') await tx.approvalDecision.create({ data: { requestId, actorId: manager.id, method: 'HUMAN', decision: result, reason, decidedAt } })
      await tx.historyReviewSnapshot.create({ data: { id: malformed ? randomUUID() : request.id, taskSnapshotId: task.id, attemptNumber: 1, submittedAt: start,
        state: request.state, decision: result === 'PENDING' ? null : result, method: result === 'PENDING' ? null : 'HUMAN', reviewerName: result === 'PENDING' ? null : manager.name, reason, decidedAt: result === 'PENDING' ? null : decidedAt } })
    }
    if (comments) for (const [body, createdAt] of [['Visible before close', start], ['Hidden after close', capturedAt]] as const) {
      const comment = await tx.taskComment.create({ data: { weeklyTaskId: task.id, authorId: manager.id, body, createdAt } })
      await tx.historyCommentSnapshot.create({ data: { id: comment.id, taskSnapshotId: task.id, authorName: manager.name, body, createdAt } })
    }
    if (extraCorrupt) {
      const bad = await tx.weeklyTask.create({ data: { ownerId: owner.id, trackerId: tracker.id, seriesId: (await tx.taskSeries.create({ data: { ownerId: owner.id } })).id,
        title: 'Missing required review', activity: 'Invalid archive evidence', startsOn: start, endsOn: start, status: 'AWAITING_APPROVAL', createdAt: start, updatedAt: start } })
      await tx.historyTaskSnapshot.create({ data: { id: bad.id, historyWeekId: archive.id, ownerId: owner.id, ownerName: owner.name,
        title: bad.title, activity: bad.activity, startsOn: start, endsOn: start, status: bad.status, carryRequested: false, carriedFrom: false, createdAt: start, revision: 0 } })
    }
    for (let index = 0; index < extraTasks; index++) {
      const createdAt = new Date(start.getTime() + index + 1)
      const extra = await tx.weeklyTask.create({ data: { ownerId: owner.id, trackerId: tracker.id, seriesId: (await tx.taskSeries.create({ data: { ownerId: owner.id } })).id,
        title: `Additional frozen task ${index + 1}`, activity: 'Captured task activity', startsOn: start, endsOn: start, status: 'PENDING', createdAt, updatedAt: createdAt } })
      await tx.historyTaskSnapshot.create({ data: { id: extra.id, historyWeekId: archive.id, ownerId: owner.id, ownerName: owner.name,
        title: extra.title, activity: extra.activity, startsOn: start, endsOn: start, status: extra.status, carryRequested: false, carriedFrom: false, createdAt, revision: 0 } })
    }
  }
  await tx.workWeek.update({ where: { id: week.id }, data: { rosterCapturedAt: capturedAt } })
  if (publication) await tx.auditEvent.create({ data: { action: 'HISTORY_SNAPSHOT_PUBLISHED', targetType: 'HistoryWeekSnapshot', targetId: archive.id, createdAt: capturedAt,
    after: { week: isoDay(start), capturedAt: capturedAt.toISOString(), people: people.length, tasks: empty ? 0 : 1 + extraTasks + (extraCorrupt ? 1 : 0) } } })
  return { week: isoDay(start), weekId: week.id, archiveId: archive.id, taskId, requestId, seriesId: lineageSeries }
}
