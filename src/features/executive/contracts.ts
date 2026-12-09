import type { Page, ReadClock, Selection } from '../employee/contracts.ts'
export type FigureState = 'AVAILABLE' | 'WITHHELD' | 'UNAVAILABLE' | 'NOT_OPEN' | 'OUTSIDE_COVERAGE'
export type Figure = { value: number | null; state: FigureState }
export type ExecutiveSummary = { employees: Figure; submission: Figure; completion: Figure }
export type ExecutiveBusiness = { businessId: string; name: string | null; metrics: ExecutiveSummary }
export type ExecutiveUnit = { businessId: string; unitId: string; businessName: string | null; name: string | null; metrics: ExecutiveSummary }
export type ExecutiveDashboard = ReadClock & {
  currentWeekStart: string; selection: Selection; includedWeeks: string[]
  weeks: { week: string; state: FigureState }[]; metrics: ExecutiveSummary
  businesses: Page<ExecutiveBusiness>; units: Page<ExecutiveUnit>
  trend: { week: string; submission: Figure; completion: Figure }[]
}
export type ExecutiveView = { anchor: string | null; selection: Selection | null; businessPage: number; unitPage: number; calendar?: { currentWeekStart: string; asOf: string } }
export const initialExecutiveView = (): ExecutiveView => ({ anchor: null, selection: null, businessPage: 1, unitPage: 1 })
export const figureLabels: Record<FigureState, string> = {
  AVAILABLE: 'Available', WITHHELD: 'Withheld', UNAVAILABLE: 'Unavailable', NOT_OPEN: 'Not open', OUTSIDE_COVERAGE: 'Outside coverage',
}
export const figureText = (figure: Figure, percent = false) => figure.state === 'AVAILABLE' ? `${figure.value}${percent ? '%' : ''}` : figureLabels[figure.state]
