import 'dotenv/config'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import express from 'express'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { createAuth } from '../../server/auth/provider.ts'
import { createAuthService } from '../../server/auth/service.ts'
import { createDatabase } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { registerExecutive } from '../../server/executive/router.ts'
import { executivePrintFits, executiveReportCsv } from '../../server/executive/report-projection.ts'
import { monthWeeks, reportMonth, reportSchedule } from '../../server/business-director/report-calendar.ts'
import { eligibleMonths } from '../../server/business-director/report-catalogue.ts'
import { CsvLimitFailure, csvLimits } from '../../server/exports/csv.ts'
import type { ExecutiveMonthlyReport, ExecutiveReportCatalogue, ExecutivePrintReport } from '../../src/features/executive/reports-contracts.ts'
import type { ExecutiveDashboard } from '../../src/features/executive/contracts.ts'
import { figureText } from '../../src/features/executive/contracts.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)), config = readAuthConfig()
const service = createAuthService(db, createAuth(db, config)), server = createServer(), cookies = new Map<string, string>()
let fixture: Awaited<ReturnType<typeof executiveFixtures>>, base = ''
before(async () => {
  await initializeHistory(db); fixture = await executiveFixtures(db, config, true, true)
  for (const key of ['executive', 'director']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; '))
  }
  const app = express(), router = express.Router()
  registerExecutive(router, db, service, config); app.use('/api', router); server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/executive`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (path: string, who = 'executive', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
async function read<T = ExecutiveMonthlyReport>(path: string) {
  const response = await get(path); assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store'); return await response.json() as T
}
const monthUrl = (index = 0) => `/reports/${fixture.months[index]}`
const output = (index: number, format: 'print' | 'export.csv', tag?: string) => get(`${monthUrl(index)}/${format}`, 'executive', tag ? { 'If-Match': tag } : {})
const value = (value: number) => ({ value, state: 'AVAILABLE' as const })

test('AC1 schedule uses WAT, Friday ownership and both the report day and final stored freeze', async () => {
  assert.equal(isoDay(monthWeeks('2026-05')[0]), '2026-04-27')
  assert.equal(reportSchedule('2026-01', 2).toISOString(), '2026-02-01T23:00:00.000Z')
  for (const input of ['2026-1', '0000-01', '9999-12', '2026-13']) assert.throws(() => reportMonth(input))
  const month = fixture.months[0], settings = await db.trackerSettings.findUniqueOrThrow({ where: { id: 'workforce-group' } }), scheduled = reportSchedule(month, settings.monthEndDay)
  const finalWeek = await db.workWeek.findUniqueOrThrow({ where: { startsOn: monthWeeks(month).at(-1)! } })
  const cutoff = new Date(Math.max(scheduled.getTime(), finalWeek.freezesAt.getTime()))
  await db.$transaction(async (tx) => {
    assert.ok(!(await eligibleMonths(tx, month, settings.monthEndDay, new Date(cutoff.getTime() - 1))).months.includes(month))
    assert.ok((await eligibleMonths(tx, month, settings.monthEndDay, cutoff)).months.includes(month))
  })
})
test('AC2 complete report deduplicates transfers, uses latest labels and weights raw weekly work', async () => {
  const data = await read(monthUrl()), second = await read(monthUrl() + '?page=2')
  assert.equal(data.complete, true); assert.equal(data.businesses.total, 30); assert.equal(data.businesses.items.length, 25)
  assert.equal(data.viewTag, second.viewTag); assert.deepEqual(data.metrics.employees, value(10))
  const all = [...data.businesses.items, ...second.businesses.items], a = all.find((row) => row.businessId === fixture.a.id)!, b = all.find((row) => row.businessId === fixture.b.id)!
  assert.equal(a.name, `Renamed ${fixture.a.name}`); assert.deepEqual(a.metrics.employees, value(7)); assert.deepEqual(b.metrics.employees, value(8))
  const weeks = monthWeeks(fixture.months[0]), count = weeks.length
  assert.deepEqual(data.metrics.completion, value(Math.round((26 + count * 3) / (26 + count * 6) * 100)))
  const last = isoDay(weeks.at(-1)!), dashboard = await read<ExecutiveDashboard>(`/dashboard?from=${isoDay(weeks[0])}&to=${isoDay(shiftDay(day(last), 4))}`)
  assert.deepEqual(data.metrics, dashboard.metrics)
  assert.deepEqual(Object.keys(a).sort(), ['businessId', 'metrics', 'name'])
})
test('AC3 weekly suppression carries through monthly figures and partial months expose only verified weekly groups', async () => {
  const hidden = await read(monthUrl(1)); assert.equal(hidden.complete, true)
  assert.equal(hidden.metrics.submission.state, 'WITHHELD'); assert.equal(hidden.metrics.completion.state, 'WITHHELD')
  const partial = await read(monthUrl(2)); assert.equal(partial.complete, false); assert.equal(partial.viewTag, null)
  assert.equal(partial.metrics.employees.state, 'UNAVAILABLE'); assert.equal(partial.businesses.total, 0)
  assert.equal(partial.weekly.length, partial.includedWeeks.length - 2)
  assert.equal(partial.includedWeeks.filter((week) => week.state === 'UNAVAILABLE').length, 2)
  for (const week of partial.weekly) assert.equal(partial.includedWeeks.find((row) => row.week === week.week)?.state, 'FROZEN')
  for (const format of ['print', 'export.csv'] as const) assert.equal((await output(2, format, '"anything"')).status, 409)
  const zero = await read(monthUrl(3)); assert.equal(zero.complete, true); assert.deepEqual(zero.metrics.employees, value(0)); assert.equal(zero.businesses.total, 0)
  assert.equal(readCsv(await (await output(3, 'export.csv', zero.viewTag!)).text()).length, 2)
})
test('AC4,5 complete CSV and print match every preview page, protect unsafe labels and exclude personal evidence', async () => {
  const first = await read(monthUrl()), second = await read(monthUrl() + '?page=2'), all = [...first.businesses.items, ...second.businesses.items]
  const csvResponse = await output(0, 'export.csv', first.viewTag!), csv = readCsv(await csvResponse.text())
  assert.equal(csvResponse.status, 200); assert.equal(csvResponse.headers.get('content-disposition'), `attachment; filename="executive-report-${fixture.months[0]}.csv"`)
  assert.equal(csvResponse.headers.get('x-content-type-options'), 'nosniff'); assert.equal(csv.length, 32)
  assert.deepEqual(csv[0], ['Month', 'Scope', 'Name', 'Employees', 'Submission rate', 'Completion rate'])
  assert.deepEqual(csv[1], [first.month, 'Group', 'Workforce Group', '10', '86%', first.metrics.completion.value + '%'])
  assert.ok(csv.some((row) => row[2].startsWith('Text: \t=Formula')))
  all.forEach((business, index) => assert.deepEqual(csv[index + 2], [first.month, 'Business', /^\s*=/.test(business.name ?? '') ? 'Text: ' + business.name : business.name ?? 'Unavailable',
    figureText(business.metrics.employees), figureText(business.metrics.submission, true), figureText(business.metrics.completion, true)]))
  const response = await output(0, 'print', first.viewTag!), printed = await response.json() as ExecutivePrintReport
  assert.equal(response.status, 200); assert.deepEqual(printed.businesses, all); assert.deepEqual(printed.metrics, first.metrics)
  const text = JSON.stringify(printed)
  for (const forbidden of ['Private delivery', 'Private captured work', 'Executive fixture', 'numerator', 'denominator', 'ownerId', 'archiveId', 'taskIds']) assert.ok(!text.includes(forbidden), forbidden)
  assert.equal((await output(0, 'print')).status, 428); assert.equal((await output(0, 'export.csv', '"stale"')).status, 412)
})
test('AC1,4 latest complete searches beyond the visible catalogue page with the exact preview tag', async () => {
  const first = await read<ExecutiveReportCatalogue>('/reports'), last = await read<ExecutiveReportCatalogue>('/reports?page=99999')
  assert.equal(first.reports.items.length, 25); assert.equal(last.reports.items.length, 0)
  assert.ok(first.latestComplete); assert.deepEqual(first.latestComplete, last.latestComplete)
  const preview = await read('/reports/' + first.latestComplete.month)
  assert.equal(preview.complete, true); assert.equal(preview.viewTag, first.latestComplete.viewTag)
  const unverified = await read('/reports/' + first.reports.items.find((entry) => !entry.complete)!.month)
  assert.equal(unverified.weekly.length, 0); assert.equal(unverified.metrics.employees.state, 'UNAVAILABLE')
})
test('AC4,5 row and encoded byte bounds distinguish CSV and print before output', () => {
  const metrics = { employees: value(0), submission: value(0), completion: value(0) }, business = { businessId: 'safe', name: 'Zero', metrics }
  assert.ok(executivePrintFits({ businesses: Array(1000).fill(business) }, 1000)); assert.equal(executivePrintFits({}, 1001), false)
  assert.equal(executivePrintFits({ name: 'é'.repeat(csvLimits.bytes / 2) }, 1), false)
  assert.throws(() => executiveReportCsv('2026-01', metrics, Array(10000).fill(business)), CsvLimitFailure)
  assert.throws(() => executiveReportCsv('2026-01', metrics, [{ ...business, name: 'é'.repeat(csvLimits.bytes / 2) }]), CsvLimitFailure)
})
test('AC6 selectors, authority, out of catalogue months and request guards fail without attachments', async () => {
  for (const suffix of ['?businessId=x', '?unitId=x', '?personId=x', '?page=0', '?page=1&page=2', '?unknown=x']) assert.equal((await get(monthUrl() + suffix)).status, 400)
  assert.equal((await get(monthUrl() + '/print?page=2', 'executive', { 'If-Match': '"tag"' })).status, 400)
  assert.equal((await get(monthUrl(), 'director')).status, 403); assert.equal((await get(monthUrl(), 'absent')).status, 401)
  for (const month of ['1800-01', '9999-11']) { const response = await get('/reports/' + month); assert.equal(response.status, 404); assert.equal(response.headers.get('content-disposition'), null) }
  assert.equal((await get(monthUrl(), 'executive', { origin: 'https://wrong.invalid' })).status, 403)
  assert.equal((await get(monthUrl(), 'executive', { 'If-Match': '"tag"' })).status, 400)
})
test('AC6 an expired session cannot reuse a previously released report or output tag', async () => {
  const report = await read(monthUrl())
  await db.authSession.updateMany({ where: { userId: fixture.people.get('executive')!.id }, data: { expiresAt: new Date(0) } })
  for (const path of [monthUrl(), monthUrl() + '/print', monthUrl() + '/export.csv']) {
    const response = await get(path, 'executive', path === monthUrl() ? {} : { 'If-Match': report.viewTag! })
    assert.equal(response.status, 401); assert.equal(response.headers.get('content-disposition'), null)
  }
})
