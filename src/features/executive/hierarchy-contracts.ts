import type { Page, ReadClock, Selection } from '../employee/contracts.ts'
import type { ExecutiveSummary, ExecutiveUnit, Figure, FigureState } from './contracts.ts'
export type DirectorLabel = { value: string | null; state: 'AVAILABLE' | 'UNASSIGNED' | 'UNAVAILABLE' }
export type HierarchyPeriod = ReadClock & {
  currentWeekStart: string; selection: Selection; includedWeeks: string[]; weeks: { week: string; state: FigureState }[]; directoryComplete: boolean
}
export type TreeBusiness = { businessId: string; name: string | null; director: DirectorLabel; employees: Figure; unitCount: number | null; units: Page<ExecutiveUnit> }
export type OrganisationTree = HierarchyPeriod & { kind: 'organisation'; businesses: Page<TreeBusiness> }
export type BusinessDetail = HierarchyPeriod & {
  kind: 'business'; businessId: string; name: string | null; director: DirectorLabel
  metrics: ExecutiveSummary & { leave: Figure }; units: Page<ExecutiveUnit>; trend: ScopeTrend[]
}
export type UnitMetrics = ExecutiveSummary & { tasks: Figure; approved: Figure; inProgress: Figure; awaitingApproval: Figure; blockedOrDeclined: Figure }
export type ScopeTrend = { week: string; submission: Figure; completion: Figure }
export type UnitDetail = HierarchyPeriod & { kind: 'unit'; businessId: string; businessName: string | null; unitId: string; name: string | null; metrics: UnitMetrics; trend: ScopeTrend[] }
export type HierarchyRead = OrganisationTree | BusinessDetail | UnitDetail
