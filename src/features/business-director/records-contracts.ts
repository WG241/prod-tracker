import type { Page, ReadClock, Selection } from '../employee/contracts.ts'
import type { Availability } from './contracts.ts'
import type { UnitTaskDetail } from './units-contracts.ts'

export const recordStatuses = { ALL: 'All statuses', APPROVED: 'Completed', BLOCKED: 'Blocked', ON_HOLD: 'On hold' } as const
export type RecordStatus = keyof typeof recordStatuses
export type RecordRow = {
  personId: string; week: string; name: string; unitId: string; unitName: string; managerName: string
  tasks: number | null; approved: number | null; blocked: number | null; completion: number | null
  excluded: boolean; canRead: boolean
}
export type RecordList = ReadClock & {
  currentWeekStart: string; latestFrozenWeek: string; selection: Selection
  filters: { search: string; status: RecordStatus }; includedWeeks: string[]
  availability: { week: string; state: Availability }[]; complete: boolean
  records: Page<RecordRow>; viewTag: string | null
}
export type RecordTask = UnitTaskDetail['task'] & {
  review: UnitTaskDetail['review']; lateDecision: UnitTaskDetail['lateDecision']
}
export type FrozenRecord = ReadClock & {
  row: RecordRow; availability: Availability; complete: boolean; tasks: Page<RecordTask>
}
export type RecordsView = {
  selection: Selection | null; anchor: string | null; search: string; status: RecordStatus; page: number
  drawer: { personId: string; name: string; week: string; page: number } | null
}
export const initialRecordsView = (): RecordsView => ({ selection: null, anchor: null, search: '', status: 'ALL', page: 1, drawer: null })
export function recordsFilename(selection: Selection) {
  return `performance-records-${selection.kind === 'week' ? selection.week : `${selection.from}-to-${selection.to}`}.csv`
}
