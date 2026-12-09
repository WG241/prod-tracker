import type { Page, ReadClock } from '../employee/contracts.ts'
import type { ExecutiveBusiness, ExecutiveSummary } from './contracts.ts'
import type { RecordsAvailability } from './records-contracts.ts'

export type ExecutiveReportEntry = {
  month: string; scheduledAt: string; complete: boolean; viewTag: string | null
  capabilities: { csv: boolean; print: boolean; ppt: false }
}
export type ExecutiveReportCatalogue = ReadClock & {
  coverage: string | null; reports: Page<ExecutiveReportEntry>; latestComplete: ExecutiveReportEntry | null
}
export type ExecutiveMonthlyReport = ReadClock & ExecutiveReportEntry & {
  generatedAt: string; metrics: ExecutiveSummary
  includedWeeks: { week: string; state: RecordsAvailability }[]
  weekly: { week: string; metrics: ExecutiveSummary }[]
  businesses: Page<ExecutiveBusiness>
}
export type ExecutivePrintReport = Omit<ExecutiveMonthlyReport, 'businesses'> & { businesses: ExecutiveBusiness[] }
export const executiveReportFilename = (month: string) => `executive-report-${month}.csv`
