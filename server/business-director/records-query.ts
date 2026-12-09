import { recordStatuses } from '../../src/features/business-director/records-contracts.ts'
import type { RecordStatus } from '../../src/features/business-director/records-contracts.ts'
import { isoDay, shiftDay, watMidnight } from '../data-model/calendar.ts'
import { EmployeeFailure, monday } from '../employee/calendar.ts'
import { page, period, selectors } from '../line-manager/query.ts'
import type { Tx } from './scope.ts'
import { RecordsFailure } from './records-errors.ts'

export async function latestFrozenWeek(tx: Tx, at: Date) {
  const transitions: Date[] = []
  for (let start = monday(at); start.getUTCFullYear() >= 1; start = shiftDay(start, -7)) {
    const stored = await tx.workWeek.findUnique({ where: { startsOn: start }, select: { freezesAt: true } })
    const freeze = stored?.freezesAt ?? watMidnight(shiftDay(start, 5))
    if (freeze <= at) return { week: isoDay(start), transitions }
    transitions.push(freeze)
  }
  throw new EmployeeFailure('SERVICE_UNAVAILABLE', 503)
}
export function recordsQuery(url: string, at: Date, latest: string, exporting = false) {
  const query = selectors(url, ['week', 'from', 'to', 'search', 'status', ...(exporting ? [] : ['page'])])
  const search = query.get('search') ?? '', status = query.get('status') ?? 'ALL'
  if (search.length > 120 || search.includes('\0')) throw new EmployeeFailure('INVALID_INPUT', 400)
  if (status === 'ON_LEAVE') throw new RecordsFailure('FILTER_UNAVAILABLE', 422)
  if (!Object.hasOwn(recordStatuses, status)) throw new EmployeeFailure('INVALID_INPUT', 400)
  if (!query.has('week') && !query.has('from') && !query.has('to')) {
    if (exporting) throw new EmployeeFailure('INVALID_INPUT', 400)
    query.set('week', latest)
  }
  return { ...period(query, at), search: search.trim().toLowerCase(), status: status as RecordStatus, page: page(query, 'page') }
}
