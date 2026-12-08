import type { Page, ReadClock, Selection } from '../employee/contracts.ts'
import type { ExecutiveSummary } from './contracts.ts'
export type BusinessRecord = { week: string; businessId: string; name: string | null; metrics: ExecutiveSummary }
export type RecordsState = 'COMPLETE' | 'INCOMPLETE' | 'EMPTY_PERIOD'
export type RecordsAvailability = 'FROZEN' | 'CURRENT' | 'NOT_OPEN' | 'OUTSIDE_COVERAGE' | 'UNAVAILABLE'
export type ExecutiveRecords = ReadClock & {
  selection: Selection; latestFrozenWeek: string; businessId: string | null; includedWeeks: string[]
  availability: { week: string; state: RecordsAvailability }[]; state: RecordsState
  businesses: { businessId: string; name: string | null }[]; records: Page<BusinessRecord>
  csv: { state: 'READY' | 'INCOMPLETE' | 'EMPTY_PERIOD' | 'TOO_LARGE'; viewTag: string | null }
}
export type ExecutiveRecordsView = {
  selection: Selection | null; anchor: string | null; businessId: string | null; page: number
  calendar?: { latestFrozenWeek: string; currentWeekStart: string; asOf: string }
}
export const initialExecutiveRecordsView = (): ExecutiveRecordsView => ({ selection: null, anchor: null, businessId: null, page: 1 })
export const executiveRecordsFilename = (selection: Selection) => `executive-performance-records-${selection.kind === 'week' ? selection.week : `${selection.from}-to-${selection.to}`}.csv`
