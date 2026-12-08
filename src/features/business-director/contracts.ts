import type { Page, ReadClock, Selection } from '../employee/contracts.ts'
import type { TrendWeek } from '../line-manager/dashboard-view.ts'

export type Availability = 'CURRENT' | 'FROZEN' | 'UNAVAILABLE' | 'NOT_OPEN' | 'OUTSIDE_COVERAGE'
export type DirectorMetrics = {
  submission: number | null; completion: number | null; totalTasks: number | null
  approved: number | null; inProgress: number | null; awaitingApproval: number | null; peopleOnLeave: number | null
}
export type UnitComparison = { unitId: string; name: string; submission: number | null; completion: number | null }
export type UnitsTarget = { unitId: string; selection: Selection }
export type DirectorBacklog = {
  reviewerId: string; reviewerName: string; unitId: string; unitName: string
  count: number; oldestDays: number; overdue: boolean; target: UnitsTarget
}
export type DirectorBlocker = {
  id: string; seriesId: string; title: string; ownerName: string; reason: string; week: string; stale: boolean; repeated: boolean
}
export type DirectorDashboard = ReadClock & {
  timezone: 'Africa/Lagos'; currentWeekStart: string; business: { id: string; name: string }
  selection: Selection; includedWeeks: string[]; weeks: { week: string; availability: Availability }[]
  metrics: DirectorMetrics; units: Page<UnitComparison>; trend: TrendWeek[]
  backlog: Page<DirectorBacklog> & { overdue: boolean; unavailable: boolean }
  blockers: Page<DirectorBlocker> & { unavailable: boolean }
}
export type DirectorSection = 'units' | 'backlog' | 'blockers'
export type DirectorView = {
  anchor: string | null; selection: Selection | null; pages: Partial<Record<DirectorSection, number>>
  dismissed?: { selection: string; ids: string[] }
}
