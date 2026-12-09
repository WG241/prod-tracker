import 'dotenv/config'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import express from 'express'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { createAuth } from '../../server/auth/provider.ts'
import { createAuthService } from '../../server/auth/service.ts'
import { registerBusinessDirector } from '../../server/business-director/router.ts'
import { boundedPrintReport, readMonthlyReport } from '../../server/business-director/reports.ts'
import { eligibleMonths } from '../../server/business-director/report-catalogue.ts'
import { monthWeeks, reportMonth, reportSchedule } from '../../server/business-director/report-calendar.ts'
import { isoDay, shiftDay, watMidnight } from '../../server/data-model/calendar.ts'
import { createDatabase, databaseClock } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import type { MonthlyReport, PrintableReport, ReportCatalogue } from '../../src/features/business-director/reports-contracts.ts'
import { reportsFixtures } from '../helpers/reports-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'
import { historicalFixtures } from '../helpers/historical-fixtures.ts'
import type { DirectorDashboard } from '../../src/features/business-director/contracts.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL))
const config = readAuthConfig(), service = createAuthService(db, createAuth(db, config)), server = createServer()
let fixture: Awaited<ReturnType<typeof reportsFixtures>>, base = ''
const cookies = new Map<string, string>()
before(async () => {
  await initializeHistory(db)
  fixture = await reportsFixtures(db, config)
  for (const key of ['director', 'otherDirector', 'emptyDirector', 'manager']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '))
  }
  const app = express(), router = express.Router()
  registerBusinessDirector(router, db, service, config)
  app.use('/api', router); server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/business-director/reports`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (path = '', who = 'director', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
async function read<T>(path = '', who = 'director') {
  const response = await get(path, who)
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as T
}

test('AC2 Friday assigns crossing weeks to the month and schedule begins at WAT midnight', () => {
  assert.deepEqual(monthWeeks('2026-05').map(isoDay), ['2026-04-27', '2026-05-04', '2026-05-11', '2026-05-18', '2026-05-25'])
  assert.deepEqual(monthWeeks('2028-02').map(isoDay), ['2028-01-31', '2028-02-07', '2028-02-14', '2028-02-21'])
  assert.equal(reportSchedule('2026-12', 28).toISOString(), '2027-01-27T23:00:00.000Z')
  for (const value of ['0000-01', '9999-12', '2026-1', '2026-13', '2026-02-01', ' 2026-02']) assert.throws(() => reportMonth(value))
  assert.equal(reportMonth('0001-01'), '0001-01')
})

test('AC1 catalogue pages scheduled months while Raw data identifies the newest complete month across every page', async () => {
  const first = await read<ReportCatalogue>()
  assert.equal(first.business.id, fixture.business.id)
  assert.equal(first.reports.items.length, 25)
  assert.ok(first.reports.total > 25)
  assert.equal(first.latestComplete?.month, fixture.month)
  const report = await read<MonthlyReport>('/' + fixture.month)
  assert.equal(first.latestComplete?.viewTag, report.viewTag)
  assert.equal((await read<ReportCatalogue>('?page=9007199254740991')).reports.items.length, 0)
  assert.ok(first.reports.items.every((entry, index, items) => !index || entry.month < items[index - 1].month))
  assert.equal((await read<ReportCatalogue>('?page=2')).latestComplete?.month, fixture.month)
})

test('AC2 complete metrics and task population use frozen close status and weighted weekly denominators', async () => {
  const first = await read<MonthlyReport>('/' + fixture.month), second = await read<MonthlyReport>(`/${fixture.month}?page=2`)
  const rows = [...first.tasks.items, ...second.tasks.items]
  assert.equal(first.complete, true)
  assert.equal(first.tasks.total, 26 + fixture.weeks.length)
  assert.equal(first.metrics.totalTasks, rows.length)
  assert.equal(first.metrics.approved, 1)
  assert.equal(first.metrics.submission, 25)
  assert.equal(first.metrics.completion, Math.round(100 / (rows.length - (fixture.weeks.length === 5 ? 2 : 1))))
  assert.equal(first.excludedEmployeeWeeks, fixture.weeks.length)
  assert.equal(first.viewTag, second.viewTag)
  assert.equal(new Set(rows.map((task) => task.id)).size, rows.length)
  assert.equal(rows.find((task) => task.id === fixture.weeks[1].taskId)?.status, 'AWAITING_APPROVAL')
  assert.equal(rows.find((task) => task.id === fixture.weeks[1].taskId)?.reason, null)
  assert.equal(rows.find((task) => task.id === fixture.weeks[2].taskId)?.carried, true)
  assert.equal(rows.find((task) => task.id === fixture.weeks[3].taskId)?.reason, 'Please supply the missing delivery evidence.')
  assert.equal(JSON.stringify(first).includes('reviewerName'), false)
  assert.equal(first.metrics.peopleOnLeave, null)
  const weeks = monthWeeks(fixture.month), response = await fetch(base.replace(/reports$/, 'dashboard') + `?from=${isoDay(weeks[0])}&to=${isoDay(shiftDay(weeks.at(-1)!, 4))}`, { headers: { cookie: cookies.get('director')! } })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json() as DirectorDashboard).metrics, first.metrics)
})

test('AC3 partial preview includes only fully verified weeks and no partial attachments', async () => {
  const report = await read<MonthlyReport>('/' + fixture.partial)
  assert.equal(report.complete, false)
  assert.equal(report.viewTag, null)
  assert.equal(report.tasks.total, 1)
  assert.equal(report.metrics.approved, 1)
  assert.equal(report.metrics.submission, 25)
  assert.equal(report.includedWeeks.filter((week) => week.state === 'FROZEN').length, 1)
  for (const action of ['export.csv', 'print']) {
    const response = await get(`/${fixture.partial}/${action}`, 'director', { 'If-Match': '"old"' })
    assert.equal(response.status, 409)
    assert.equal(response.headers.get('content-disposition'), null)
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'REPORT_INCOMPLETE')
  }
  const catalogue = await read<ReportCatalogue>(), missing = await read<MonthlyReport>('/' + catalogue.reports.items[0].month)
  assert.equal(missing.complete, false)
  assert.equal(missing.tasks.total, 0)
  assert.ok(Object.values(missing.metrics).every((value) => value === null))
})

test('AC4,5 CSV and print contain every task in preview order across pages', async () => {
  const report = await read<MonthlyReport>('/' + fixture.month), second = await read<MonthlyReport>(`/${fixture.month}?page=2`)
  const csv = await get(`/${fixture.month}/export.csv`, 'director', { 'If-Match': report.viewTag! })
  assert.equal(csv.status, 200)
  assert.equal(csv.headers.get('content-disposition'), `attachment; filename="business-performance-${fixture.month}.csv"`)
  const rows = readCsv(await csv.text())
  assert.equal(rows[0].length, 12)
  assert.equal(rows.length, report.tasks.total + 1)
  assert.deepEqual(rows.slice(1).map((row) => row[4]), [...report.tasks.items, ...second.tasks.items].map((task) => task.title))
  assert.equal(rows.filter((row) => row[9] === 'Yes').length, 1)
  assert.equal(rows.filter((row) => row[11] === 'Yes').length, 1)
  const printed = await get(`/${fixture.month}/print`, 'director', { 'If-Match': report.viewTag! })
  assert.equal(printed.status, 200)
  assert.deepEqual((await printed.json() as PrintableReport).tasks, [...report.tasks.items, ...second.tasks.items])
})

test('AC3 complete empty business returns valid zero metrics and a header only CSV', async () => {
  const report = await read<MonthlyReport>('/' + fixture.month, 'emptyDirector')
  assert.equal(report.complete, true)
  assert.equal(report.tasks.total, 0)
  assert.equal(report.metrics.totalTasks, 0)
  assert.equal(report.metrics.completion, 0)
  const csv = await get(`/${fixture.month}/export.csv`, 'emptyDirector', { 'If-Match': report.viewTag! })
  assert.equal(csv.status, 200)
  assert.equal(readCsv(await csv.text()).length, 1)
})

test('AC6 output rechecks exact month, business and view while rejecting unsupported selectors', async () => {
  const report = await read<MonthlyReport>('/' + fixture.month)
  for (const action of ['print', 'export.csv']) {
    assert.equal((await get(`/${fixture.month}/${action}`)).status, 428)
    assert.equal((await get(`/${fixture.month}/${action}`, 'director', { 'If-Match': '"stale"' })).status, 412)
    assert.equal((await get(`/${fixture.month}/${action}`, 'emptyDirector', { 'If-Match': report.viewTag! })).status, 412)
    assert.equal((await get(`/${fixture.month}/${action}?page=1`, 'director', { 'If-Match': report.viewTag! })).status, 400)
    assert.equal((await get(`/${fixture.month}/${action}`, 'director', { origin: 'https://outside.example' })).status, 403)
  }
  for (const path of ['?businessId=anything', '?page=0', '?page=1&page=2', '/2026-13', '/9999-12', `/${fixture.month}?unitId=anything`]) assert.equal((await get(path)).status, 400)
  assert.equal((await get('/9999-11')).status, 404)
  assert.equal((await get('/0001-01')).status, 404)
  assert.equal((await get('', 'none')).status, 401)
  assert.equal((await get('', 'manager')).status, 403)
  const otherCatalogue = await read<ReportCatalogue>('', 'otherDirector')
  const foreign = await get('/' + fixture.month, 'otherDirector')
  // Earlier verified empty archives can establish coverage even before this business existed.
  // A month inside that actor's catalogue is a private partial preview, not a foreign record.
  const covered = !!otherCatalogue.coverage && fixture.month >= otherCatalogue.coverage
  assert.equal(foreign.status, covered ? 200 : 404)
  const other = await foreign.json() as MonthlyReport
  if (covered) {
    assert.equal(other.business.id, fixture.other.id)
    assert.equal(other.complete, false)
    assert.equal(other.tasks.total, 0)
    assert.deepEqual(other.tasks.items, [])
    assert.equal(other.viewTag, null)
    assert.deepEqual(other.capabilities, { csv: false, print: false, ppt: false })
    for (const action of ['print', 'export.csv']) {
      const response = await get(`/${fixture.month}/${action}`, 'otherDirector', { 'If-Match': report.viewTag! })
      assert.equal(response.status, 409)
      assert.equal(response.headers.get('content-disposition'), null)
    }
  }
  assert.equal(JSON.stringify(other).includes(fixture.people.get('owner')!.name), false)
})

test('AC1 schedule waits for the last freeze and the configured reporting instant', async () => {
  const scheduled = reportSchedule(fixture.month, 1)
  await db.$transaction(async (tx) => {
    assert.equal((await eligibleMonths(tx, fixture.month, 1, new Date(scheduled.getTime() - 1))).months.includes(fixture.month), false)
    assert.equal((await eligibleMonths(tx, fixture.month, 1, scheduled)).months.includes(fixture.month), true)
  })
  const month = '2029-02', last = monthWeeks(month).at(-1)!, delayed = new Date(reportSchedule(month, 28).getTime() + 86400000)
  const rollback = new Error('ROLLBACK_FIXTURE')
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.workWeek.create({ data: { startsOn: last, planningLocksAt: watMidnight(shiftDay(last, 1)), freezesAt: delayed } })
    assert.equal((await eligibleMonths(tx, month, 28, reportSchedule(month, 28))).months.includes(month), false)
    assert.equal((await eligibleMonths(tx, month, 28, delayed)).months.includes(month), true)
    throw rollback
  }), rollback)
})

test('AC5 print enforces task and encoded byte limits before returning a payload', async () => {
  const first = await read<MonthlyReport>('/' + fixture.month), payload = { ...first, tasks: first.tasks.items }
  assert.equal(boundedPrintReport({ ...payload, tasks: Array.from({ length: 1000 }, () => payload.tasks[0]) }).tasks.length, 1000)
  assert.throws(() => boundedPrintReport({ ...payload, tasks: Array.from({ length: 1001 }, () => payload.tasks[0]) }), { code: 'EXPORT_TOO_LARGE', status: 422 })
  assert.throws(() => boundedPrintReport({ ...payload, tasks: [{ ...payload.tasks[0], activity: '😀'.repeat(3 * 1024 * 1024) }] }), { code: 'EXPORT_TOO_LARGE', status: 422 })
})

test('AC2,6 current transfers and directory edits preserve captured report labels and view preconditions', async () => {
  const before = await read<MonthlyReport>('/' + fixture.month), owner = fixture.people.get('owner')!
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: owner.assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: owner.id, role: 'EMPLOYEE', businessId: fixture.other.id, unitId: fixture.outside.id,
      managerId: fixture.people.get('otherManager')!.id, effectiveFrom: at } })
    await tx.user.update({ where: { id: owner.id }, data: { name: 'Present day directory label' } })
    await tx.unit.update({ where: { id: fixture.unit.id }, data: { name: 'Renamed present unit' } })
  })
  const after = await read<MonthlyReport>('/' + fixture.month)
  assert.deepEqual(after.tasks, before.tasks)
  assert.deepEqual(after.metrics, before.metrics)
  assert.equal(after.viewTag, before.viewTag)
  assert.equal((await get(`/${fixture.month}/export.csv`, 'director', { 'If-Match': before.viewTag! })).status, 200)
})

test('AC6 every output rechecks a revoked director assignment and cannot reuse an old actor', async () => {
  const report = await read<MonthlyReport>('/' + fixture.month), session = await service.current(new Headers({ cookie: cookies.get('director')! }))
  assert.ok(session.context && session.internalSessionId)
  const actor = { context: session.context, sessionId: session.internalSessionId }
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: fixture.people.get('director')!.assignmentId }, data: { effectiveTo: at } })
    const business = await tx.business.create({ data: { name: `Transferred report director ${fixture.tag}` } })
    await tx.employmentAssignment.create({ data: { userId: actor.context.user.id, role: 'BUSINESS_DIRECTOR', businessId: business.id, effectiveFrom: at } })
  })
  for (const output of ['print', 'csv'] as const) {
    if (output === 'print') await assert.rejects(readMonthlyReport(db, actor, base + `/${fixture.month}/print`, fixture.month, 'print', report.viewTag!), { status: 403 })
    else await assert.rejects(readMonthlyReport(db, actor, base + `/${fixture.month}/export.csv`, fixture.month, 'csv', report.viewTag!), { status: 403 })
  }
  const response = await get(`/${fixture.month}/export.csv`, 'director', { 'If-Match': report.viewTag! })
  assert.notEqual(response.status, 200)
  assert.equal(response.headers.get('content-disposition'), null)
})
