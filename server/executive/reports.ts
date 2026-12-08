import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { ExecutiveMonthlyReport, ExecutivePrintReport, ExecutiveReportCatalogue } from '../../src/features/executive/reports-contracts.ts'
import { executiveReportFilename } from '../../src/features/executive/reports-contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { reportMonth } from '../business-director/report-calendar.ts'
import { ReportFailure } from '../business-director/report-errors.ts'
import { page, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { executivePrincipal } from './scope.ts'
import { authorizeExecutiveMonth, executiveReportCatalogue } from './report-catalogue.ts'
import { executivePrintFits, executiveReportCsv, projectExecutiveMonths } from './report-projection.ts'

export async function readExecutiveReports(db: PrismaClient, actor: Actor, url: string): Promise<ExecutiveReportCatalogue> {
  return db.$transaction(async (tx) => {
    const { at, expiresAt, assignment } = await executivePrincipal(tx, actor)
    const result = await executiveReportCatalogue(tx, actor.context.user.id, at, page(selectors(url, ['page']), 'page'))
    return { ...clock(at, expiresAt.toISOString(), [...result.transitions, ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]), coverage: result.coverage, reports: result.reports, latestComplete: result.latestComplete }
  }, readBounds)
}
export async function readExecutiveMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string): Promise<ExecutiveMonthlyReport>
export async function readExecutiveMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output: 'print', ifMatch: string | undefined): Promise<ExecutivePrintReport>
export async function readExecutiveMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output: 'csv', ifMatch: string | undefined): Promise<{ filename: string; content: string }>
export async function readExecutiveMonthlyReport(db: PrismaClient, actor: Actor, url: string, value: string, output?: 'print' | 'csv', ifMatch?: string) {
  return db.$transaction(async (tx) => {
    const { at, expiresAt, assignment } = await executivePrincipal(tx, actor), month = reportMonth(value)
    const requested = page(selectors(url, output ? [] : ['page']), 'page'), { monthEndDay } = await authorizeExecutiveMonth(tx, month, at)
    if (output && !ifMatch) throw new ReportFailure('PRECONDITION_REQUIRED', 428)
    const { weeks, businesses, ...entry } = (await projectExecutiveMonths(tx, actor.context.user.id, [month], monthEndDay, at))[0]
    if (output && !entry.complete) throw new ReportFailure('REPORT_INCOMPLETE', 409)
    if (output && !entry.capabilities[output]) throw new ReportFailure('EXPORT_TOO_LARGE', 422)
    if (output && entry.viewTag !== ifMatch) throw new ReportFailure('VIEW_CHANGED', 412)
    if (output === 'csv') return { filename: executiveReportFilename(month), content: executiveReportCsv(month, entry.metrics, businesses) }
    const base = { ...clock(at, expiresAt.toISOString(), [...weeks.map((week) => week.freezesAt), ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]), ...entry, generatedAt: at.toISOString() }
    if (output === 'print') {
      const result = { ...base, businesses }
      if (!executivePrintFits(result, businesses.length)) throw new ReportFailure('EXPORT_TOO_LARGE', 422)
      return result
    }
    return { ...base, businesses: slice(businesses, requested) }
  }, readBounds)
}
