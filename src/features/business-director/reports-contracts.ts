import type { Page, ReadClock } from '../employee/contracts.ts'
import type { Availability, DirectorMetrics } from './contracts.ts'
import type { taskStatuses } from '../employee/contracts.ts'

export type ReportEntry = {
  month: string; scheduledAt: string; complete: boolean; viewTag: string | null
  capabilities: { csv: boolean; print: boolean; ppt: false }
}
export type ReportCatalogue = ReadClock & {
  business: { id: string; name: string }; coverage: string | null
  reports: Page<ReportEntry>; latestComplete: ReportEntry | null
}
export type ReportTask = {
  id: string; week: string; employee: string; unit: string; manager: string; title: string; activity: string
  startsOn: string; endsOn: string; status: keyof typeof taskStatuses; reason: string | null; carried: boolean
}
export type MonthlyReport = ReadClock & ReportEntry & {
  business: { id: string; name: string }; generatedAt: string
  includedWeeks: { week: string; state: Availability }[]; metrics: DirectorMetrics
  excludedEmployeeWeeks: number; tasks: Page<ReportTask>
}
export type PrintableReport = Omit<MonthlyReport, 'tasks'> & { tasks: ReportTask[] }
export type ReportsView = { page: number; preview: { month: string; page: number; printFocus: boolean } | null }
export const initialReportsView = (): ReportsView => ({ page: 1, preview: null })
export function reportMonthLabel(month: string) {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))
}
export const reportFilename = (month: string) => `business-performance-${month}.csv`
export const reportWatDate = (instant: string) => new Date(new Date(instant).getTime() + 3600000).toISOString().slice(0, 10)
