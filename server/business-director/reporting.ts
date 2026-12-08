import type { TaskStatus, WorkWeek } from '../../src/generated/prisma/client.ts'
import type { Availability, DirectorMetrics } from '../../src/features/business-director/contracts.ts'
import { expectedWorkingDays, isoDay, shiftDay } from '../data-model/calendar.ts'
import { weekProjection } from '../employee/calendar.ts'
import { protection } from '../employee/history-evidence.ts'
import { effective } from '../line-manager/scope.ts'
import type { Tx } from './scope.ts'
import { frozenReporting } from './frozen.ts'

export type ReportingMember = { id: string; name: string; unitId: string; unitName: string; days: number; fullLeave: boolean | null
  businessName?: string; managerName?: string; department?: string | null }
export type ReportingTask = {
  id: string; ownerId: string; seriesId: string; carriedFromId: string | null; title: string
  reason: string | null; endsOn: Date; status: TaskStatus; activity: string; startsOn: Date; createdAt: Date
}
export type ReportingWeek = {
  start: Date; stored: WorkWeek | null; freezesAt: Date; availability: Availability
  members: Map<string, ReportingMember>; tasks: ReportingTask[]; units: Map<string, string>
  evidence?: { kind: 'CURRENT' | 'FROZEN'; archiveId: string | null; publicationId?: string; incompleteOwners: Set<string> }
}

export async function directorReporting(tx: Tx, dates: Date[], current: Date, businessId: string, at: Date, personId?: string, frozenOnly = false) {
  const proof = await protection(tx)
  const settings = proof.settings
  if (!settings) throw new Error('SETTINGS_UNAVAILABLE')
  const stored = await tx.workWeek.findMany({ where: { startsOn: { in: dates } } })
  const byDate = new Map(stored.map((row) => [isoDay(row.startsOn), row]))
  const weeks = new Map<string, ReportingWeek>()
  for (const start of dates) {
    const row = byDate.get(isoDay(start)) ?? null
    const freezesAt = row?.freezesAt ?? new Date(weekProjection(start, null, settings, [], at, false).state.freezesAt)
    const availability: Availability = start > current ? 'NOT_OPEN' : start.getTime() === current.getTime() && freezesAt > at ? 'CURRENT' : 'UNAVAILABLE'
    weeks.set(isoDay(start), { start, stored: row, freezesAt, availability, members: new Map(), tasks: [], units: new Map() })
  }
  const live = weeks.get(isoDay(current))
  if (live?.availability === 'CURRENT' && !frozenOnly) {
    live.evidence = { kind: 'CURRENT', archiveId: null, incompleteOwners: new Set() }
    const units = await tx.unit.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true } })
    live.units = new Map(units.map((unit) => [unit.id, unit.name]))
    const people = await tx.user.findMany({ where: { id: personId, accountStatus: 'ACTIVE', assignments: { some: { ...effective(at), role: 'EMPLOYEE', businessId } } },
      include: { assignments: { where: { effectiveFrom: { lt: live.freezesAt }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date(current.getTime() - 3600000) } }] },
        include: { unit: true, manager: { select: { name: true } }, business: { select: { name: true } } } }, leaves: { where: { createdAt: { lte: at }, startsOn: { lte: shiftDay(current, 4) }, OR: [{ cancelledAt: null }, { cancelledAt: { gt: at } }] } } },
    })
    for (const person of people) {
      const assignments = person.assignments.filter((a) => a.effectiveFrom <= at && (!a.effectiveTo || a.effectiveTo > at))
      const assignment = assignments.length === 1 ? assignments[0] : null
      if (!assignment || assignment.role !== 'EMPLOYEE' || assignment.businessId !== businessId || !assignment.unitId
        || !assignment.unit || assignment.unit.archivedAt || assignment.unit.businessId !== businessId) { live.availability = 'UNAVAILABLE'; continue }
      const days = expectedWorkingDays(person, person.assignments, person.leaves, current, live.freezesAt, at)
      const fullLeave = days === 0 && [0, 1, 2, 3, 4].every((offset) => {
        const date = shiftDay(current, offset)
        return person.leaves.some((leave) => leave.startsOn <= date && (leave.actualReturnOn ?? leave.expectedReturnOn) > date)
      })
      live.members.set(person.id, { id: person.id, name: person.name?.trim() || 'Staff member', unitId: assignment.unitId, unitName: assignment.unit.name, days, fullLeave,
        businessName: assignment.business?.name, managerName: assignment.manager?.name?.trim() || 'Staff member', department: assignment.departmentLabel })
    }
    if (live.stored && live.members.size) {
      const tasks = await tx.weeklyTask.findMany({ where: { ownerId: { in: [...live.members.keys()] }, tracker: { weekId: live.stored.id }, deletedAt: null } })
      live.tasks = tasks.map((task) => ({ ...task, reason: task.blockerReason }))
    }
  }
  const closed = [...weeks.values()].filter((week) => week.availability === 'UNAVAILABLE' && week.freezesAt <= at)
  await frozenReporting(tx, closed, businessId, proof, at, personId)
  return { weeks, settings }
}

export function metrics(weeks: ReportingWeek[], unitId?: string): DirectorMetrics {
  const available = weeks.filter((week) => week.availability === 'CURRENT' || week.availability === 'FROZEN')
  if (weeks.some((week) => week.availability === 'UNAVAILABLE') || (weeks.length > 0 && !available.length)) {
    return { submission: null, completion: null, totalTasks: null, approved: null, inProgress: null, awaitingApproval: null, peopleOnLeave: null }
  }
  let expected = 0, submitted = 0, totalTasks = 0, approved = 0, inProgress = 0, awaitingApproval = 0, eligible = 0
  const leave = new Set<string>()
  let unknownLeave = false
  for (const week of available) {
    const byOwner = new Map<string, ReportingTask[]>()
    for (const task of week.tasks) {
      const tasks = byOwner.get(task.ownerId) ?? []
      tasks.push(task)
      byOwner.set(task.ownerId, tasks)
    }
    for (const member of week.members.values()) {
      if (unitId && member.unitId !== unitId) continue
      if (member.fullLeave === null) unknownLeave = true
      else if (member.fullLeave) leave.add(member.id)
      if (member.days <= 0) continue
      expected++
      const tasks = byOwner.get(member.id) ?? []
      if (tasks.length) submitted++
      for (const task of tasks) {
        if (task.status === 'CANCELLED') continue
        totalTasks++
        if (task.status === 'AWAITING_APPROVAL') awaitingApproval++
        else eligible++
        if (task.status === 'APPROVED') approved++
        if (task.status === 'IN_PROGRESS') inProgress++
      }
    }
  }
  return { submission: expected ? Math.round(submitted / expected * 100) : 0, completion: eligible ? Math.round(approved / eligible * 100) : 0,
    totalTasks, approved, inProgress, awaitingApproval, peopleOnLeave: unknownLeave ? null : leave.size }
}
