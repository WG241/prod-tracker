import type { DirectorBacklog, DirectorBlocker } from '../../src/features/business-director/contracts.ts'
import type { Selection } from '../../src/features/employee/contracts.ts'
import { isoDay, shiftDay, watCalendarDay } from '../data-model/calendar.ts'
import { reviewInclude, submittedWork } from '../line-manager/review-scope.ts'
import { effective } from '../line-manager/scope.ts'
import type { ReportingWeek } from './reporting.ts'
import type { Tx } from './scope.ts'

export async function directorBacklog(tx: Tx, weeks: ReportingWeek[], businessId: string, at: Date, threshold: number, selection: Selection) {
  const owners = [...new Set(weeks.flatMap((week) => [...week.members.keys()]))]
  const requests = await tx.approvalRequest.findMany({ where: { state: 'PENDING', decision: null, submittedAt: { lte: at },
    task: { deletedAt: null, status: 'AWAITING_APPROVAL', tracker: { weekId: { in: weeks.flatMap((week) => week.stored ? [week.stored.id] : []) } } },
    OR: [{ submittedById: { in: owners } }, { submitter: { assignments: { some: { ...effective(at), role: 'EMPLOYEE', businessId } } } }],
  }, include: reviewInclude(at) })
  const reviewers = await tx.user.findMany({ where: { id: { in: [...new Set(requests.flatMap((row) => row.assignedManagerId ? [row.assignedManagerId] : []))] },
    assignments: { some: { ...effective(at), role: 'LINE_MANAGER', businessId } } },
    select: { id: true, name: true, accountStatus: true, assignments: { where: effective(at), take: 2, include: { unit: true } } } })
  const byReviewer = new Map(reviewers.map((row) => [row.id, row]))
  const byWeek = new Map(weeks.flatMap((week) => week.stored ? [[week.stored.id, week] as const] : []))
  const groups = new Map<string, { value: DirectorBacklog; oldest: Date }>()
  const transitions: Date[] = []
  let unavailable = weeks.some((week) => week.availability === 'UNAVAILABLE')
  for (const row of requests) {
    if (row.task.approvals[0]?.id !== row.id) continue
    const week = byWeek.get(row.task.tracker.weekId)!
    const member = week.members.get(row.submittedById)
    const employee = row.submitter.assignments.length === 1 ? row.submitter.assignments[0] : null
    const reviewer = row.assignedManagerId ? byReviewer.get(row.assignedManagerId) : null
    const manager = reviewer?.assignments.length === 1 ? reviewer.assignments[0] : null
    const submitted = submittedWork(row)
    if (!member || !['CURRENT', 'FROZEN'].includes(week.availability) || row.submitter.accountStatus !== 'ACTIVE'
      || employee?.role !== 'EMPLOYEE' || employee.businessId !== businessId || !employee.unitId || employee.unit?.archivedAt
      || employee.managerId !== row.assignedManagerId || reviewer?.accountStatus !== 'ACTIVE' || manager?.role !== 'LINE_MANAGER'
      || manager.businessId !== businessId || !manager.unitId || manager.unit?.archivedAt || !submitted
      || (week.availability === 'FROZEN' && !week.tasks.some((task) => task.id === row.task.id && task.ownerId === member.id))) {
      unavailable = true
      continue
    }
    const unitId = member.unitId
    const key = `${reviewer.id}:${unitId}`
    const old = groups.get(key)
    const oldest = !old || row.submittedAt < old.oldest ? row.submittedAt : old.oldest
    const days = Math.floor((at.getTime() - oldest.getTime()) / 86400000)
    groups.set(key, { oldest, value: { reviewerId: reviewer.id, reviewerName: reviewer.name?.trim() || 'Staff member', unitId, unitName: member.unitName,
      count: (old?.value.count ?? 0) + 1, oldestDays: days, overdue: days >= threshold, target: { unitId, selection } } })
    const age = Math.floor((at.getTime() - row.submittedAt.getTime()) / 86400000)
    transitions.push(new Date(row.submittedAt.getTime() + (age + 1) * 86400000))
    if (employee.effectiveTo) transitions.push(employee.effectiveTo)
    if (manager.effectiveTo) transitions.push(manager.effectiveTo)
  }
  const items = [...groups.values()].sort((a, b) => a.oldest.getTime() - b.oldest.getTime()
    || a.value.reviewerId.localeCompare(b.value.reviewerId) || a.value.unitId.localeCompare(b.value.unitId)).map((row) => row.value)
  return { items, transitions, unavailable, overdue: items.some((row) => row.overdue) }
}

export function directorBlockers(selected: ReportingWeek[], all: Map<string, ReportingWeek>, at: Date) {
  const series = new Map<string, DirectorBlocker & { endsOn: string }>()
  for (const week of selected.toSorted((a, b) => a.start.getTime() - b.start.getTime())) {
    if (!['CURRENT', 'FROZEN'].includes(week.availability)) continue
    const reference = watCalendarDay(week.availability === 'CURRENT' ? at : new Date(week.freezesAt.getTime() - 1))
    const predecessor = all.get(isoDay(shiftDay(week.start, -7)))
    const parents = new Map(predecessor && ['CURRENT', 'FROZEN'].includes(predecessor.availability)
      ? predecessor.tasks.map((task) => [task.id, task]) : [])
    for (const task of week.tasks) {
      const owner = week.members.get(task.ownerId)
      if (task.status !== 'BLOCKED' || !owner) continue
      const stale = task.endsOn < reference
      const parent = task.carriedFromId ? parents.get(task.carriedFromId) : null
      const repeated = !!parent && parent.ownerId === task.ownerId && parent.seriesId === task.seriesId && parent.status === 'BLOCKED'
      if (!stale && !repeated) continue
      series.set(task.seriesId, { id: task.id, seriesId: task.seriesId, title: task.title.slice(0, 240), ownerName: owner.name.slice(0, 320),
        reason: task.reason?.trim().slice(0, 4000) || 'Blocked', week: isoDay(week.start), stale, repeated, endsOn: isoDay(task.endsOn) })
    }
  }
  return [...series.values()].sort((a, b) => b.week.localeCompare(a.week) || a.endsOn.localeCompare(b.endsOn) || a.id.localeCompare(b.id))
    .map(({ endsOn: _endsOn, ...row }) => row)
}
