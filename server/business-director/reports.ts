import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { MonthlyReport, PrintableReport, ReportCatalogue } from '../../src/features/business-director/reports-contracts.ts'
import { reportFilename } from '../../src/features/business-director/reports-contracts.ts'
import { taskStatuses } from '../../src/features/employee/contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay } from '../data-model/calendar.ts'
import { CsvLimitFailure, csvLimits, writeCsv } from '../exports/csv.ts'
import { page, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { authorizeReportMonth, reportCatalogue } from './report-catalogue.ts'
import { projectReportMonths, reportMetrics, reportRows } from './report-projection.ts'
import { reportMonth } from './report-calendar.ts'
import { ReportFailure } from './report-errors.ts'

export function boundedPrintReport(report: PrintableReport) {
  if (report.tasks.length > 1000 || Buffer.byteLength(JSON.stringify(report), 'utf8') > csvLimits.bytes) throw new ReportFailure('EXPORT_TOO_LARGE', 422)
  return report
}

export async function readReports(db: PrismaClient, actor: Actor, url: string): Promise<ReportCatalogue> {
  return db.$transaction(async (tx) => {
    const principal = await directorPrincipal(tx, actor), requested = page(selectors(url, ['page']), 'page')
    const result = await reportCatalogue(tx, actor.context.user.id, principal.business.id, principal.at, requested)
    return { ...clock(principal.at, principal.expiresAt.toISOString(), result.transitions), business: { id: principal.business.id, name: principal.business.name },
      coverage: result.coverage, reports: result.reports, latestComplete: result.latestComplete }
  }, readBounds)
}

export async function readMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string): Promise<MonthlyReport>
export async function readMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output: 'print', ifMatch: string | undefined): Promise<PrintableReport>
export async function readMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output: 'csv', ifMatch: string | undefined): Promise<{ filename: string; content: string }>
export async function readMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output?: 'print' | 'csv', ifMatch?: string) {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt } = await directorPrincipal(tx, actor), month = reportMonth(value)
    const requested = page(selectors(url, output ? [] : ['page']), 'page')
    const { monthEndDay } = await authorizeReportMonth(tx, business.id, month, at)
    if (output && !ifMatch) throw new ReportFailure('PRECONDITION_REQUIRED', 428)
    const projection = (await projectReportMonths(tx, actor.context.user.id, business.id, [month], monthEndDay, at))[0]
    const { weeks, ...entry } = projection
    if (output && !entry.complete) throw new ReportFailure('REPORT_INCOMPLETE', 409)
    if (output && ifMatch !== entry.viewTag) throw new ReportFailure('VIEW_CHANGED', 412)
    const tasks = await reportRows(tx, weeks)
    const base = { ...clock(at, expiresAt.toISOString(), weeks.map((week) => week.freezesAt)), ...entry,
      business: { id: business.id, name: business.name }, generatedAt: at.toISOString(),
      includedWeeks: weeks.map((week) => ({ week: isoDay(week.start), state: week.availability })), metrics: reportMetrics(weeks),
      excludedEmployeeWeeks: weeks.filter((week) => week.availability === 'FROZEN').reduce((count, week) => count + [...week.members.values()].filter((member) => member.days === 0).length, 0) }
    if (output === 'csv') {
      try {
        return { filename: reportFilename(month), content: writeCsv(['Week starting', 'Employee', 'Unit', 'Manager', 'Task', 'Activity', 'Start', 'End', 'Status at close', 'Approved at close', 'Blocker or decline reason', 'Carried from a previous week'],
          tasks.map((task) => [task.week, task.employee, task.unit, task.manager, task.title, task.activity, task.startsOn, task.endsOn, taskStatuses[task.status], task.status === 'APPROVED' ? 'Yes' : 'No', task.reason ?? '', task.carried ? 'Yes' : 'No'])) }
      } catch (error) { if (error instanceof CsvLimitFailure) throw new ReportFailure('EXPORT_TOO_LARGE', 422); throw error }
    }
    if (output === 'print') {
      return boundedPrintReport({ ...base, tasks })
    }
    return { ...base, tasks: slice(tasks, requested) }
  }, readBounds)
}
