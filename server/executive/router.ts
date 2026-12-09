import express from 'express'
import type { ErrorRequestHandler, Router, Request, Response, RequestHandler } from 'express'
import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../auth/config.ts'
import type { AuthService } from '../auth/service.ts'
import { providerHeaders } from '../auth/service.ts'
import { AuthFailure } from '../auth/errors.ts'
import { forwardCookies } from '../auth/router.ts'
import { EmployeeFailure } from '../employee/calendar.ts'
import { readExecutiveDashboard } from './dashboard.ts'
import { readExecutiveBusinesses } from './businesses.ts'
import { taskIdentity, TaskFailure } from '../employee/task-validation.ts'
import type { Actor } from '../auth/owner-write.ts'
import { readExecutiveRecords, exportExecutiveRecords } from './records.ts'
import { RecordsFailure } from '../business-director/records-errors.ts'
import { ReportFailure } from '../business-director/report-errors.ts'
import { readExecutiveReports, readExecutiveMonthlyReport } from './reports.ts'

export function registerExecutive(api: Router, db: PrismaClient, service: AuthService, config: AuthConfig) {
  const router = express.Router({ strict: true, caseSensitive: true })
  const read = <T>(load: (actor: Actor, request: Request) => Promise<T>, send?: (response: Response, value: T) => void): RequestHandler => async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    const origin = request.get('origin'), site = request.get('sec-fetch-site')
    if (origin && origin !== config.origin || site && site !== 'same-origin' && site !== 'none') throw new AuthFailure('FORBIDDEN', 403)
    if (request.method !== 'GET' || !send && request.get('if-match') !== undefined || request.get('transfer-encoding') !== undefined || Number(request.get('content-length') ?? 0) !== 0) throw new EmployeeFailure('INVALID_INPUT', 400)
    const session = await service.current(providerHeaders(request.headers))
    forwardCookies(response, session.headers)
    if (!session.context || !session.internalSessionId) throw new AuthFailure('SESSION_REQUIRED', 401)
    if (session.context.role !== 'EXECUTIVE') throw new AuthFailure('FORBIDDEN', 403)
    const value = await load({ context: session.context, sessionId: session.internalSessionId }, request)
    if (send) send(response, value)
    else response.json(value)
  }
  router.all('/dashboard', read((actor, request) => readExecutiveDashboard(db, actor, request.originalUrl)))
  router.all('/reports', read((actor, request) => readExecutiveReports(db, actor, request.originalUrl)))
  router.all('/reports/:month', read((actor, request) => readExecutiveMonthlyReport(db, actor, request.originalUrl, String(request.params.month))))
  router.all('/reports/:month/print', read((actor, request) => readExecutiveMonthlyReport(db, actor, request.originalUrl, String(request.params.month), 'print', request.get('if-match')), (response, report) => { response.json(report) }))
  router.all('/reports/:month/export.csv', read((actor, request) => readExecutiveMonthlyReport(db, actor, request.originalUrl, String(request.params.month), 'csv', request.get('if-match')), (response, file) => {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.content)
  }))
  router.all('/performance-records', read((actor, request) => readExecutiveRecords(db, actor, request.originalUrl)))
  router.all('/performance-records/export.csv', read((actor, request) => exportExecutiveRecords(db, actor, request.originalUrl, request.get('if-match')), (response, file) => {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.content)
  }))
  router.all('/businesses', read((actor, request) => readExecutiveBusinesses(db, actor, request.originalUrl)))
  router.all('/businesses/:businessId', read((actor, request) => readExecutiveBusinesses(db, actor, request.originalUrl, taskIdentity(request.params.businessId))))
  router.all('/businesses/:businessId/units/:unitId', read((actor, request) => readExecutiveBusinesses(db, actor, request.originalUrl, taskIdentity(request.params.businessId), taskIdentity(request.params.unitId))))
  const errors: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    const failure = error instanceof AuthFailure || error instanceof EmployeeFailure || error instanceof RecordsFailure || error instanceof ReportFailure ? error : error instanceof URIError || error instanceof TaskFailure ? new EmployeeFailure('INVALID_INPUT', 400) : new AuthFailure('SERVICE_UNAVAILABLE', 503)
    if (failure.status >= 500) console.error('EXECUTIVE_DASHBOARD_UNAVAILABLE')
    response.status(failure.status).json({ error: { code: failure.code, message: failure.message } })
  }
  router.use(errors)
  api.use('/executive', router)
}
