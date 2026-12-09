import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Role, PrismaClient, Prisma } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../../server/auth/config.ts'
import { provision } from '../../server/auth/provision.ts'
import { day, isoDay, shiftDay, watMidnight } from '../../server/data-model/calendar.ts'
import { historicalFixtures } from './historical-fixtures.ts'
import { monthWeeks, moveMonth } from '../../server/business-director/report-calendar.ts'

export async function executiveFixtures(db: PrismaClient, config: AuthConfig, records = false, monthly = false) {
  const password = process.env.LOCAL_AUTH_TEST_PASSWORD
  assert.ok(password)
  const tag = randomUUID().slice(0, 8), known = new Set((await db.workWeek.findMany({ select: { startsOn: true } })).map((week) => isoDay(week.startsOn)))
  let start = day('1900-01-01')
  while (Array.from({ length: 17 }, (_, index) => -35 + index * 7).some((offset) => known.has(isoDay(shiftDay(start, offset))))) start = shiftDay(start, 112)
  // Stay before the director fixtures' continuing 1990 employment, and keep browser paging manageable.
  let firstMonth = '1988-01'
  if (monthly) {
    while (Array.from({ length: 4 }, (_, index) => moveMonth(firstMonth, index)).flatMap(monthWeeks).some((date) => known.has(isoDay(date)))) firstMonth = moveMonth(firstMonth, -4)
    start = monthWeeks(firstMonth)[0]
  }
  const months = Array.from({ length: 4 }, (_, index) => moveMonth(firstMonth, index))
  const fixture = await historicalFixtures(async (tx) => {
    const end = monthly ? monthWeeks(months[3])[0] : shiftDay(start, 77), createdAt = shiftDay(start, -1), transfer = shiftDay(start, 14)
    const a = await tx.business.create({ data: { name: `000 Executive A ${tag}` } }), b = await tx.business.create({ data: { name: `000 Executive B ${tag}` } }), empty = await tx.business.create({ data: { name: `000 Executive Empty ${tag}` } })
    const moving = await tx.unit.create({ data: { name: `Main ${tag}`, businessId: a.id } }), unitB = await tx.unit.create({ data: { name: `Main B ${tag}`, businessId: b.id } }), small = await tx.unit.create({ data: { name: `ZZ Small ${tag}`, businessId: a.id } })
    const moved = await tx.unit.create({ data: { name: `Moved ${tag}`, businessId: b.id } })
    const people = new Map<string, { id: string; email: string; name: string; role: Role; businessId: string | null; unitId: string | null; managerId: string | null; assignmentId: string; transferredAssignmentId?: string }>()
    const person = async (key: string, role: Role, businessId: string | null, unitId: string | null, managerId: string | null = null, historical = true) => {
      const id = `f25-${tag}-${key}`, name = `Executive fixture ${key} ${tag}`, email = `${id}@example.invalid`.toLowerCase()
      await tx.user.create({ data: { id, name, email, accountStatus: historical ? 'INACTIVE' : 'ACTIVE', ...(historical ? { createdAt, updatedAt: createdAt, deactivatedAt: end } : {}) } })
      const assignment = await tx.employmentAssignment.create({ data: { userId: id, role, businessId, unitId, managerId,
        effectiveFrom: historical ? createdAt : new Date(), effectiveTo: historical ? end : null, ...(historical ? { createdAt } : {}) } })
      const value = { id, name, email, role, businessId, unitId, managerId, assignmentId: assignment.id }
      people.set(key, value); return value
    }
    await person('executive', 'EXECUTIVE', null, null, null, false)
    await person('director', 'BUSINESS_DIRECTOR', a.id, null, null, false)
    await person('historicalDirectorA', 'BUSINESS_DIRECTOR', a.id, null)
    await person('historicalDirectorB', 'BUSINESS_DIRECTOR', b.id, null)
    await person('historicalDirectorEmpty', 'BUSINESS_DIRECTOR', empty.id, null)
    const businessNames = new Map([[a.id, a.name], [b.id, b.name], [empty.id, empty.name]])
    if (records) for (let index = 0; index < 27; index++) {
      const business = await tx.business.create({ data: { name: index === 26 ? `\t=Formula, "business" ${tag}` : `100 Records ${String(index).padStart(2, '0')} ${tag}` } })
      businessNames.set(business.id, business.name)
      await person(`recordsDirector${index}`, 'BUSINESS_DIRECTOR', business.id, null)
    }
    const managerA = await person('managerA', 'LINE_MANAGER', a.id, moving.id), managerB = await person('managerB', 'LINE_MANAGER', b.id, unitB.id)
    for (const key of ['a0', 'a1', 'a2', 'full', 'missing']) await person(key, 'EMPLOYEE', a.id, moving.id, managerA.id)
    for (const key of ['b0', 'b1', 'b2']) await person(key, 'EMPLOYEE', b.id, unitB.id, managerB.id)
    for (const key of ['small0', 'small1']) await person(key, 'EMPLOYEE', a.id, small.id, managerA.id)
    for (let index = 0; index < 26; index++) {
      const unit = await tx.unit.create({ data: { name: `Empty ${String(index).padStart(2, '0')} ${tag}`, businessId: a.id } })
      await person(`emptyManager${index}`, 'LINE_MANAGER', a.id, unit.id)
    }
    for (const key of ['managerA', 'a0', 'a1', 'a2', 'full', 'missing']) {
      const value = people.get(key)!
      await tx.employmentAssignment.update({ where: { id: value.assignmentId }, data: { effectiveTo: transfer } })
      const next = await tx.employmentAssignment.create({ data: { userId: value.id, role: value.role, businessId: b.id, unitId: moved.id,
        managerId: value.role === 'EMPLOYEE' ? managerA.id : null, effectiveFrom: transfer, effectiveTo: end, createdAt } })
      value.transferredAssignmentId = next.id
    }
    // Current Employees are separate from the dated history, so repeated fixture runs do not contaminate old global rosters.
    const currentManager = await person('currentManager', 'LINE_MANAGER', a.id, small.id, null, false)
    for (const key of ['current0', 'current1', 'current2']) await person(key, 'EMPLOYEE', a.id, small.id, currentManager.id, false)
    const unitNames = new Map((await tx.unit.findMany({ where: { businessId: { in: [a.id, b.id] } } })).map((unit) => [unit.id, unit.name]))
    const movedUnitId = moved.id
    const snapshots = new Map<string, { week: string; taskIds: string[]; archiveId: string }>()
    const capture = async (label: string, offset: number, options: { noPeople?: boolean; published?: boolean; damaged?: boolean; tiny?: boolean; late?: boolean; rare?: boolean; conflict?: boolean; missingDirector?: boolean; extraTasks?: boolean } = {}) => {
      const date = shiftDay(start, offset), freeze = watMidnight(shiftDay(date, 5)), capturedAt = shiftDay(freeze, 2)
      const week = await tx.workWeek.create({ data: { startsOn: date, planningLocksAt: watMidnight(shiftDay(date, 1)), freezesAt: freeze } })
      const archive = await tx.historyWeekSnapshot.create({ data: { weekId: week.id, startsOn: date, freezesAt: freeze, capturedAt } })
      const selected = options.noPeople ? [] : [...people.entries()].filter(([, value]) => !['EXECUTIVE'].includes(value.role) && !['director', 'currentManager', 'current0', 'current1', 'current2'].some((key) => people.get(key)?.id === value.id))
      const taskIds: string[] = []
      for (const [key, value] of selected) {
        const moved = date >= transfer && !!value.transferredAssignmentId, businessId = moved ? b.id : value.businessId!, businessName = businessNames.get(businessId)!
        const unitName = moved ? `Moved ${tag}` : value.unitId ? unitNames.get(value.unitId)! : null
        const context: Prisma.InputJsonObject = { version: 1, userId: value.id, displayName: value.name, role: value.role, accountStatus: 'ACTIVE', businessId, businessName,
          unitId: moved ? movedUnitId : value.unitId, unitName: options.conflict && key === 'a1' ? 'Contradictory captured label' : unitName, managerId: value.managerId, managerName: value.managerId ? people.get('managerA')!.id === value.managerId ? managerA.name : managerB.name : null, departmentLabel: null }
        const days = key === 'full' || key.startsWith('small') && !options.tiny ? 0 : value.role === 'EMPLOYEE' ? 5 : 0
        await tx.historyPersonSnapshot.create({ data: { historyWeekId: archive.id, userId: value.id, assignmentId: moved ? value.transferredAssignmentId! : value.assignmentId,
          contextSnapshot: options.missingDirector && key === 'historicalDirectorA' ? { invalid: true } : context, expectedWorkingDaysSnapshot: days, snapshotAt: capturedAt } })
        if (!/^[ab][012]$/.test(key)) continue
        const approved = key.startsWith('a') || options.rare && key === 'b0', late = options.late && key === 'b0'
        const status = approved || late ? 'APPROVED' : 'PENDING', decidedAt = late ? shiftDay(freeze, 1) : new Date(freeze.getTime() - 3600000)
        const tracker = await tx.weeklyTracker.create({ data: { weekId: week.id, userId: value.id, assignmentId: moved ? value.transferredAssignmentId! : value.assignmentId,
          contextSnapshot: context, expectedWorkingDaysSnapshot: days, snapshotAt: capturedAt, createdAt: date, updatedAt: date } })
        for (let taskIndex = 0; taskIndex < (options.extraTasks && key === 'a0' ? 27 : 1); taskIndex++) {
        const task = await tx.weeklyTask.create({ data: { ownerId: value.id, trackerId: tracker.id, seriesId: (await tx.taskSeries.create({ data: { ownerId: value.id } })).id,
          title: `Private delivery ${key} ${tag}`, activity: 'Private captured work', startsOn: date, endsOn: date, status, createdAt: date, updatedAt: status === 'APPROVED' ? decidedAt : date, revision: status === 'APPROVED' ? 1 : 0 } })
        taskIds.push(task.id)
        await tx.historyTaskSnapshot.create({ data: { id: task.id, historyWeekId: archive.id, ownerId: value.id, ownerName: value.name, title: task.title, activity: task.activity,
          startsOn: date, endsOn: date, status, carryRequested: false, carriedFrom: false, createdAt: date, revision: task.revision } })
        if (status === 'APPROVED') {
          const request = await tx.approvalRequest.create({ data: { weeklyTaskId: task.id, submittedById: value.id, submissionAssignmentId: moved ? value.transferredAssignmentId! : value.assignmentId,
            assignedManagerId: value.managerId!, attemptNumber: 1, submittedAt: date, state: 'DECIDED', submissionSnapshot: { version: 1, ownerId: value.id, ownerDisplayName: value.name,
              title: task.title, activity: task.activity, startsOn: isoDay(date), endsOn: isoDay(date), weekStartsOn: isoDay(date), status: 'AWAITING_APPROVAL' } } })
          await tx.approvalDecision.create({ data: { requestId: request.id, actorId: value.managerId!, method: 'HUMAN', decision: 'APPROVE', decidedAt } })
          if (!(options.damaged && key === 'a0')) await tx.historyReviewSnapshot.create({ data: { id: request.id, taskSnapshotId: task.id, attemptNumber: 1, submittedAt: date,
            state: 'DECIDED', decision: 'APPROVE', method: 'HUMAN', reviewerName: key.startsWith('a') ? managerA.name : managerB.name, decidedAt } })
        }
        }
      }
      await tx.workWeek.update({ where: { id: week.id }, data: { rosterCapturedAt: capturedAt } })
      if (options.published !== false) await tx.auditEvent.create({ data: { action: 'HISTORY_SNAPSHOT_PUBLISHED', targetType: 'HistoryWeekSnapshot', targetId: archive.id, createdAt: capturedAt,
        after: { week: isoDay(date), capturedAt: capturedAt.toISOString(), people: selected.length, tasks: taskIds.length } } })
      snapshots.set(label, { week: isoDay(date), taskIds, archiveId: archive.id })
    }
    if (monthly) {
      for (const [index, month] of months.entries()) for (const [weekIndex, date] of monthWeeks(month).entries()) {
        if (index === 0 && weekIndex === 2) businessNames.set(a.id, `Renamed ${a.name}`)
        await capture(`${month}:${weekIndex}`, (date.getTime() - start.getTime()) / 86400000, {
          extraTasks: index === 0 && weekIndex === 0, tiny: index === 1 && weekIndex === 0,
          late: index === 1 && weekIndex === 1, published: index !== 2 || weekIndex !== 1,
          damaged: index === 2 && weekIndex === 2, noPeople: index === 3,
        })
      }
    } else {
    await capture('zero', -7, { noPeople: true })
    await capture('normal', 0)
    await capture('tiny', 7, { tiny: true })
    if (records) businessNames.set(a.id, `Renamed ${a.name}`)
    await capture('transfer', 14)
    await capture('damaged', 21, { damaged: true })
    await capture('gap', 28, { published: false })
    await capture('late', 35, { late: true })
    await capture('rare', 42, { rare: true })
    await capture('conflict', 49, { conflict: true })
    await capture('directorGap', 56, { missingDirector: true })
    }
    return { tag, a, b, empty, moving, moved, small, unitB, people, snapshots, months }
  })
  for (const key of ['executive', 'director']) await provision(db, config, fixture.people.get(key)!.id, password)
  return { ...fixture, password }
}
