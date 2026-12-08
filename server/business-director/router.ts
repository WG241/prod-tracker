import express from 'express'
import type { ErrorRequestHandler, Request, RequestHandler, Response, Router } from 'express'
import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { AuthConfig } from '../auth/config.ts'
import { AuthFailure } from '../auth/errors.ts'
import { forwardCookies } from '../auth/router.ts'
import { providerHeaders } from '../auth/service.ts'
import type { AuthService } from '../auth/service.ts'
import { EmployeeFailure } from '../employee/calendar.ts'
import { readDirectorDashboard } from './dashboard.ts'
import { readUnitHistory, readUnits } from './units.ts'
import { readUnitTask } from './unit-task.ts'
import { taskIdentity, TaskFailure } from '../employee/task-validation.ts'
import type { Actor } from '../auth/owner-write.ts'
import { readRecords, exportRecords } from './records.ts'
import { readFrozenRecord } from './record-detail.ts'
import { RecordsFailure } from './records-errors.ts'
import { readReports, readMonthlyReport } from './reports.ts'
import { ReportFailure } from './report-errors.ts'

export function registerBusinessDirector(api: Router, db: PrismaClient, service: AuthService, config: AuthConfig) {
  const router = express.Router({ strict: true, caseSensitive: true })
  const read = <T>(load: (actor: Actor, request: Request) => Promise<T>, send?: (response: Response, value: T) => void): RequestHandler => async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    const origin = request.get('origin'), site = request.get('sec-fetch-site')
    if ((origin && origin !== config.origin) || (site && site !== 'same-origin' && site !== 'none')) throw new AuthFailure('FORBIDDEN', 403)
    if (request.method !== 'GET' || (!send && request.get('if-match') !== undefined) || request.get('transfer-encoding') !== undefined
      || Number(request.get('content-length') ?? 0) !== 0) throw new EmployeeFailure('INVALID_INPUT', 400)
    const session = await service.current(providerHeaders(request.headers))
    forwardCookies(response, session.headers)
    if (!session.context || !session.internalSessionId) throw new AuthFailure('SESSION_REQUIRED', 401)
    if (session.context.role !== 'BUSINESS_DIRECTOR') throw new AuthFailure('FORBIDDEN', 403)
    const value = await load({ context: session.context, sessionId: session.internalSessionId }, request)
    if (send) send(response, value)
    else response.json(value)
  }
  router.all('/dashboard', read((actor, request) => readDirectorDashboard(db, actor, request.originalUrl)))
  router.all('/reports', read((actor, request) => readReports(db, actor, request.originalUrl)))
  router.all('/reports/:month', read((actor, request) => readMonthlyReport(db, actor, request.originalUrl, request.params.month as string)))
  router.all('/reports/:month/print', read((actor, request) => readMonthlyReport(db, actor, request.originalUrl, request.params.month as string, 'print', request.get('if-match')),
    (response, report) => { response.json(report) }))
  router.all('/reports/:month/export.csv', read((actor, request) => readMonthlyReport(db, actor, request.originalUrl, request.params.month as string, 'csv', request.get('if-match')), (response, file) => {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.content)
  }))
  router.all('/performance-records', read((actor, request) => readRecords(db, actor, request.originalUrl)))
  router.all('/performance-records/export.csv', read((actor, request) => exportRecords(db, actor, request.originalUrl, request.get('if-match')), (response, file) => {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.send(file.content)
  }))
  router.all('/performance-records/people/:personId/weeks/:week', read((actor, request) => readFrozenRecord(db, actor, request.originalUrl,
    taskIdentity(request.params.personId), request.params.week as string)))
  router.all('/units', read((actor, request) => readUnits(db, actor, request.originalUrl)))
  router.all('/units/:unitId', read((actor, request) => readUnits(db, actor, request.originalUrl, taskIdentity(request.params.unitId))))
  router.all('/units/:unitId/people/:personId/history', read((actor, request) => readUnitHistory(db, actor, request.originalUrl,
    taskIdentity(request.params.unitId), taskIdentity(request.params.personId))))
  router.all('/units/:unitId/people/:personId/tasks/:taskId', read((actor, request) => readUnitTask(db, actor, request.originalUrl,
    taskIdentity(request.params.unitId), taskIdentity(request.params.personId), taskIdentity(request.params.taskId))))
  const errors: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    const failure = error instanceof AuthFailure || error instanceof EmployeeFailure || error instanceof RecordsFailure || error instanceof ReportFailure ? error
      : error instanceof TaskFailure || error instanceof URIError ? new EmployeeFailure('INVALID_INPUT', 400) : new AuthFailure('SERVICE_UNAVAILABLE', 503)
    if (failure.status >= 500) console.error('DIRECTOR_DASHBOARD_UNAVAILABLE')
    response.status(failure.status).json({ error: { code: failure.code, message: failure.message } })
  }
  router.use(errors)
  api.use('/business-director', router)
}
