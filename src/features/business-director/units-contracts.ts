import type { Page, ReadClock, Selection, TaskEntry } from '../employee/contracts.ts'
import type { Availability } from './contracts.ts'

export const unitHistoryStatuses = { ALL: 'All statuses', APPROVED: 'Completed', BLOCKED: 'Blocked', PENDING: 'Pending', IN_PROGRESS: 'In progress' } as const
export type UnitHistoryStatus = keyof typeof unitHistoryStatuses
export type UnitParticipation = 'SUBMITTED' | 'NOT_SUBMITTED' | 'ON_LEAVE' | 'NOT_EXPECTED' | 'UNAVAILABLE'
export type UnitSummary = {
  unitId: string; name: string; businessName: string; employeeCount: number | null
  submission: number | null; completion: number | null; pending: number | null
}
export type UnitRosterRow = {
  personId: string; name: string; week: string; participation: UnitParticipation
  tasks: number | null; completion: number | null; excluded: boolean; canReadHistory: boolean
}
export type UnitTaskRow = {
  id: string; week: string; title: string; employeeName: string
  startsOn: string; endsOn: string; status: TaskEntry['status']
}
export type UnitPeriod = ReadClock & {
  currentWeekStart: string; selection: Selection; includedWeeks: string[]
  availability: { week: string; state: Availability }[]; complete: boolean
}
export type UnitCatalogue = UnitPeriod & { business: { id: string; name: string }; units: Page<UnitSummary> }
export type UnitRoster = UnitPeriod & { unit: UnitSummary; rows: Page<UnitRosterRow> }
export type UnitHistory = UnitPeriod & {
  unitId: string; personId: string; personName: string; anchorWeek: string; tasks: Page<UnitTaskRow>
}
export type UnitTaskDetail = ReadClock & {
  task: { id: string; title: string; activity: string; startsOn: string; endsOn: string; status: TaskEntry['status']; reason: string | null }
  week: string; frozen: boolean
  owner: { name: string; unitName: string; businessName: string; managerName: string; department: string | null }
  review: { attempt: number; state: 'PENDING' | 'DECIDED' | 'WITHDRAWN'; submittedAt: string; decision: 'APPROVE' | 'DECLINE' | null
    decidedAt: string | null; reviewerName: string | null; reason: string | null } | null
  lateDecision: { decision: 'APPROVE' | 'DECLINE'; decidedAt: string } | null
  comments: Page<{ id: string; body: string; authorName: string; createdAt: string }>
}
export type UnitHistoryView = {
  personId: string; name: string; anchorWeek: string; origin: Selection
  selection: Selection; status: UnitHistoryStatus; page: number
  detail: { id: string; week: string; commentPage: number } | null
}
export type UnitsView = {
  location: string; selection: Selection | null; anchor: string | null; unitId: string | null
  page: number; rosterPage: number; mode: 'week' | 'month' | 'range'; history: UnitHistoryView | null
  error?: string
}
