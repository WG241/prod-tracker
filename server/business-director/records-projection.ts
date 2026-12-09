import { createHash } from 'node:crypto'
import type { RecordRow } from '../../src/features/business-director/records-contracts.ts'
import { isoDay } from '../data-model/calendar.ts'
import { directorReporting } from './reporting.ts'
import type { ReportingWeek } from './reporting.ts'
import type { Tx } from './scope.ts'
import type { recordsQuery } from './records-query.ts'

export function recordRows(weeks: ReportingWeek[], search = '', status = 'ALL'): RecordRow[] {
  const rows: RecordRow[] = []
  for (const week of weeks) {
    if (week.evidence?.kind !== 'FROZEN') continue
    const byOwner = new Map<string, ReportingWeek['tasks']>()
    for (const task of week.tasks) {
      const tasks = byOwner.get(task.ownerId) ?? []
      tasks.push(task)
      byOwner.set(task.ownerId, tasks)
    }
    for (const member of week.members.values()) {
      const tasks = byOwner.get(member.id) ?? []
      if (!member.name.toLowerCase().includes(search) || (status !== 'ALL' && !tasks.some((task) => task.status === status))) continue
      const complete = !week.evidence.incompleteOwners.has(member.id)
      const approved = tasks.filter((task) => task.status === 'APPROVED').length
      const eligible = tasks.filter((task) => !['CANCELLED', 'AWAITING_APPROVAL'].includes(task.status)).length
      rows.push({ personId: member.id, week: isoDay(week.start), name: member.name, unitId: member.unitId, unitName: member.unitName,
        managerName: member.managerName ?? 'Unavailable', tasks: complete ? tasks.length : null, approved: complete ? approved : null,
        blocked: complete ? tasks.filter((task) => task.status === 'BLOCKED').length : null,
        completion: complete && member.days > 0 ? eligible ? Math.round(approved / eligible * 100) : 0 : null,
        excluded: member.days === 0, canRead: true })
    }
  }
  return rows.sort((a, b) => (a.completion === null ? b.completion === null ? 0 : 1 : b.completion === null ? -1 : b.completion - a.completion)
    || b.week.localeCompare(a.week) || a.name.trim().toLowerCase().localeCompare(b.name.trim().toLowerCase()) || a.personId.localeCompare(b.personId))
}

export async function recordsProjection(tx: Tx, businessId: string, query: ReturnType<typeof recordsQuery>, at: Date) {
  const reporting = await directorReporting(tx, query.included, query.current, businessId, at, undefined, true)
  const weeks = query.included.map((date) => reporting.weeks.get(isoDay(date))!)
  const complete = weeks.length > 0 && weeks.every((week) => week.availability === 'FROZEN')
  return { weeks, complete, rows: recordRows(weeks, query.search, query.status) }
}

export function recordsViewTag(actorId: string, businessId: string, query: ReturnType<typeof recordsQuery>, weeks: ReportingWeek[]) {
  const canonical = { version: 1, actorId, businessId, selection: query.selection, search: query.search, status: query.status,
    sort: 'completion-desc:null-last,week-desc,name-fold-asc,id-asc',
    archives: weeks.map((week) => [isoDay(week.start), week.evidence!.archiveId, week.evidence!.publicationId]) }
  return `"${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}"`
}
