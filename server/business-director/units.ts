import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { Actor } from '../auth/owner-write.ts'
import type { UnitCatalogue, UnitRoster, UnitRosterRow, UnitSummary, UnitHistory } from '../../src/features/business-director/units-contracts.ts'
import { unitHistoryStatuses } from '../../src/features/business-director/units-contracts.ts'
import { isoDay } from '../data-model/calendar.ts'
import { EmployeeFailure } from '../employee/calendar.ts'
import { managerWeek, page, period, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { directorReporting, metrics } from './reporting.ts'
import type { ReportingWeek } from './reporting.ts'

export const missingUnitRecord = () => new EmployeeFailure('NOT_FOUND', 404)
export function unitQuery(url: string, at: Date, history = false) {
  const query = selectors(url, ['week', 'from', 'to', 'page', ...(history ? ['anchorWeek', 'status'] : [])])
  const selected = period(query, at)
  const status = query.get('status') ?? 'ALL'
  if (history && (!query.has('anchorWeek') || !Object.hasOwn(unitHistoryStatuses, status))) throw new EmployeeFailure('INVALID_INPUT', 400)
  return { ...selected, page: page(query, 'page'), anchorWeek: history ? managerWeek(query.get('anchorWeek')!) : null,
    status: status as keyof typeof unitHistoryStatuses }
}

export function unitPeriod(weeks: ReportingWeek[], selection: ReturnType<typeof period>['selection'], at: Date, expiresAt: Date) {
  return { ...clock(at, expiresAt.toISOString(), weeks.map((week) => week.freezesAt)), selection,
    includedWeeks: weeks.map((week) => isoDay(week.start)),
    availability: weeks.map((week) => ({ week: isoDay(week.start), state: week.availability })),
    complete: !weeks.some((week) => week.availability === 'UNAVAILABLE') }
}

export function unitDirectory(weeks: ReportingWeek[], businessName: string): UnitSummary[] {
  const directory = new Map<string, string>()
  for (const week of weeks) for (const [id, name] of week.units) directory.set(id, name)
  const complete = !weeks.some((week) => week.availability === 'UNAVAILABLE')
  return [...directory].sort(([idA, nameA], [idB, nameB]) => nameA.trim().toLowerCase().localeCompare(nameB.trim().toLowerCase()) || idA.localeCompare(idB))
    .map(([unitId, name]) => {
      const values = metrics(weeks, unitId)
      const members = new Set(weeks.flatMap((week) => [...week.members.values()].filter((member) => member.unitId === unitId).map((member) => member.id)))
      return { unitId, name, businessName, employeeCount: complete ? members.size : null,
        submission: values.submission, completion: values.completion, pending: values.awaitingApproval }
    })
}

export function unitRoster(weeks: ReportingWeek[], unitId: string): UnitRosterRow[] {
  return weeks.flatMap((week) => {
    const byOwner = new Map<string, ReportingWeek['tasks']>()
    for (const task of week.tasks) {
      const tasks = byOwner.get(task.ownerId) ?? []
      tasks.push(task)
      byOwner.set(task.ownerId, tasks)
    }
    return [...week.members.values()].filter((member) => member.unitId === unitId).map((member): UnitRosterRow => {
    const tasks = byOwner.get(member.id) ?? []
    const complete = !!week.evidence && !week.evidence.incompleteOwners.has(member.id)
    const eligible = tasks.filter((task) => task.status !== 'CANCELLED' && task.status !== 'AWAITING_APPROVAL')
    const completion = eligible.length ? Math.round(eligible.filter((task) => task.status === 'APPROVED').length / eligible.length * 100) : 0
    return { personId: member.id, name: member.name, week: isoDay(week.start),
      participation: !complete || member.fullLeave === null ? 'UNAVAILABLE' : member.days <= 0 ? member.fullLeave ? 'ON_LEAVE' : 'NOT_EXPECTED' : tasks.length ? 'SUBMITTED' : 'NOT_SUBMITTED',
      tasks: complete ? tasks.length : null, completion: complete && member.days > 0 ? completion : null,
      excluded: member.days === 0, canReadHistory: !!week.evidence }
    })
  }).sort((a, b) => b.week.localeCompare(a.week) || a.name.trim().toLowerCase().localeCompare(b.name.trim().toLowerCase()) || a.personId.localeCompare(b.personId))
}

export async function readUnits(db: PrismaClient, actor: Actor, url: string, unitId?: string): Promise<UnitCatalogue | UnitRoster> {
  return db.$transaction(async (tx) => {
    const principal = await directorPrincipal(tx, actor)
    const { at, business, expiresAt } = principal
    const query = unitQuery(url, at)
    const reporting = await directorReporting(tx, query.included, query.current, business.id, at)
    const weeks = query.included.map((date) => reporting.weeks.get(isoDay(date))!)
    const units = unitDirectory(weeks, business.name)
    const common = unitPeriod(weeks, query.selection, at, expiresAt)
    if (!unitId) return { ...common, business: { id: business.id, name: business.name }, units: slice(units, query.page) }
    const unit = units.find((row) => row.unitId === unitId)
    if (!unit) throw missingUnitRecord()
    return { ...common, unit, rows: slice(unitRoster(weeks, unitId), query.page) }
  }, readBounds)
}

export async function readUnitHistory(db: PrismaClient, actor: Actor, url: string, unitId: string, personId: string): Promise<UnitHistory> {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt } = await directorPrincipal(tx, actor)
    const query = unitQuery(url, at, true)
    const dates = [...new Map([...query.included, query.anchorWeek!].map((date) => [isoDay(date), date])).values()]
    const reporting = await directorReporting(tx, dates, query.current, business.id, at, personId)
    const anchor = reporting.weeks.get(isoDay(query.anchorWeek!))!
    const person = anchor.evidence ? anchor.members.get(personId) : null
    if (!person || person.unitId !== unitId) throw missingUnitRecord()
    const weeks = query.included.map((date) => reporting.weeks.get(isoDay(date))!)
    const tasks = weeks.flatMap((week) => {
      const member = week.members.get(personId)
      if (!week.evidence || member?.unitId !== unitId) return []
      return week.tasks.filter((task) => task.ownerId === personId && (query.status === 'ALL' || task.status === query.status))
        .map((task) => ({ ...task, week: isoDay(week.start), employeeName: member.name }))
    }).sort((a, b) => b.week.localeCompare(a.week) || a.startsOn.getTime() - b.startsOn.getTime()
      || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    return { ...unitPeriod(weeks, query.selection, at, expiresAt), unitId, personId, personName: person.name, anchorWeek: isoDay(query.anchorWeek!),
      tasks: slice(tasks.map((task) => ({ id: task.id, week: task.week, title: task.title, employeeName: task.employeeName,
        startsOn: isoDay(task.startsOn), endsOn: isoDay(task.endsOn), status: task.status })), query.page) }
  }, readBounds)
}
