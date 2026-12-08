import type { ExecutiveSummary, Figure, FigureState } from '../../src/features/executive/contracts.ts'
import { metrics } from '../business-director/reporting.ts'
import type { ReportingWeek } from '../business-director/reporting.ts'
import { businessKey, emptyCohort, groupKey } from './cohorts.ts'
import type { Cohort, GroupWeek } from './cohorts.ts'

export type Released = ExecutiveSummary & { tasks: Figure; approved: Figure; inProgress: Figure; awaitingApproval: Figure; blockedOrDeclined: Figure; leave: Figure }
const fields = ['employees', 'submission', 'completion', 'tasks', 'approved', 'inProgress', 'awaitingApproval', 'blockedOrDeclined', 'leave'] as const
const performance = fields.filter((key) => key !== 'employees' && key !== 'leave')
const figure = (value: number | null, state: FigureState = 'AVAILABLE'): Figure => ({ value: state === 'AVAILABLE' ? value : null, state })
const privateSize = (set: Set<string>) => set.size > 0 && set.size < 3
function adapter(week: GroupWeek, cohort: Cohort): ReportingWeek {
  return { start: week.start, stored: null, freezesAt: week.freezesAt, availability: 'FROZEN', members: cohort.members, tasks: cohort.tasks, units: new Map() }
}
function values(cohorts: { week: GroupWeek; cohort: Cohort }[]) {
  const combined = metrics(cohorts.map(({ week, cohort }) => adapter(week, cohort)))
  const employees = new Set(cohorts.flatMap(({ cohort }) => [...cohort.members.keys()]))
  const blocked = cohorts.reduce((count, { cohort }) => count + cohort.tasks.filter((task) => (cohort.members.get(task.ownerId)?.days ?? 0) > 0 && ['BLOCKED', 'DECLINED'].includes(task.status)).length, 0)
  return { employees: employees.size, submission: combined.submission, completion: combined.completion, tasks: combined.totalTasks,
    approved: combined.approved, inProgress: combined.inProgress, awaitingApproval: combined.awaitingApproval, blockedOrDeclined: blocked, leave: combined.peopleOnLeave }
}
function leaf(week: GroupWeek, cohort: Cohort, key: string): Released {
  const raw = values([{ week, cohort }])
  const result = Object.fromEntries(fields.map((field) => [field, figure(raw[field], week.state)])) as Released
  if (week.state !== 'AVAILABLE') return result
  if (week.invalidMembership.has(key)) result.employees = figure(null, 'UNAVAILABLE')
  const leave = new Set([...cohort.members.values()].filter((member) => member.fullLeave === true).map((member) => member.id))
  result.leave = raw.leave === null || week.invalidMembership.has(key) ? figure(null, 'UNAVAILABLE') : privateSize(leave) ? figure(null, 'WITHHELD') : figure(raw.leave)
  if (week.invalidPerformance.has(key)) {
    performance.forEach((field) => { result[field] = figure(null, 'UNAVAILABLE') })
    return result
  }
  const expected = new Set([...cohort.members.values()].filter((member) => member.days > 0).map((member) => member.id))
  const visible = cohort.tasks.filter((task) => expected.has(task.ownerId) && task.status !== 'CANCELLED')
  const eligible = new Set(visible.filter((task) => task.status !== 'AWAITING_APPROVAL').map((task) => task.ownerId))
  if (privateSize(expected)) result.submission = figure(null, 'WITHHELD')
  if (privateSize(eligible)) result.completion = figure(null, 'WITHHELD')
  const buckets = ['APPROVED', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'BLOCKED_OR_DECLINED', 'REMAINDER']
  const bucket = (status: string) => ['BLOCKED', 'DECLINED'].includes(status) ? 'BLOCKED_OR_DECLINED' : ['APPROVED', 'IN_PROGRESS', 'AWAITING_APPROVAL'].includes(status) ? status : 'REMAINDER'
  const hiddenTasks = privateSize(new Set(visible.map((task) => task.ownerId))) || buckets.some((name) => privateSize(new Set(visible.filter((task) => bucket(task.status) === name).map((task) => task.ownerId))))
  if (hiddenTasks) for (const field of ['tasks', 'approved', 'inProgress', 'awaitingApproval', 'blockedOrDeclined'] as const) result[field] = figure(null, 'WITHHELD')
  return result
}
function inherit(parent: Released, child: Released) {
  for (const field of fields) {
    const state = child[field].state
    if (state === 'UNAVAILABLE' || state === 'WITHHELD' && parent[field].state === 'AVAILABLE') parent[field] = figure(null, state)
  }
}
export function releaseWeek(week: GroupWeek) {
  const root = leaf(week, week.root, groupKey), businesses = new Map<string, Released>(), units = new Map<string, Released>()
  for (const [id, cohort] of week.businesses) businesses.set(id, leaf(week, cohort, businessKey(id)))
  for (const [key, cohort] of week.units) {
    const released = leaf(week, cohort, key)
    units.set(key, released)
    inherit(businesses.get(cohort.businessId!)!, released)
  }
  businesses.forEach((released) => inherit(root, released))
  return { root, businesses, units }
}
export function releaseRange(weeks: GroupWeek[], scope: { businessId?: string; unitKey?: string } = {}, releasedWeeks = new Map(weeks.map((week) => [week, releaseWeek(week)]))): Released {
  const selected = weeks.map((week) => {
    const released = releasedWeeks.get(week)!
    const cohort = scope.unitKey ? week.units.get(scope.unitKey) : scope.businessId ? week.businesses.get(scope.businessId) : week.root
    const key = scope.unitKey ?? (scope.businessId ? businessKey(scope.businessId) : groupKey)
    // A proven global roster also proves zero membership for an absent scope in that week.
    const output = scope.unitKey ? released.units.get(scope.unitKey) : scope.businessId ? released.businesses.get(scope.businessId) : released.root
    return { week, cohort: cohort ?? emptyCohort(), output: output ?? leaf(week, emptyCohort(), key) }
  })
  const available = selected.filter(({ week }) => week.state === 'AVAILABLE'), raw = values(available)
  return Object.fromEntries(fields.map((field) => {
    const states = selected.map(({ output }) => output[field].state)
    const state: FigureState = states.includes('UNAVAILABLE') ? 'UNAVAILABLE' : states.includes('WITHHELD') ? 'WITHHELD'
      : available.length || !selected.length ? 'AVAILABLE' : states.includes('NOT_OPEN') ? 'NOT_OPEN' : 'OUTSIDE_COVERAGE'
    return [field, figure(raw[field], state)]
  })) as Released
}
export const summary = ({ employees, submission, completion }: Released): ExecutiveSummary => ({ employees, submission, completion })
