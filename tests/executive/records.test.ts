import 'dotenv/config'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import express from 'express'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { createAuth } from '../../server/auth/provider.ts'
import { createAuthService } from '../../server/auth/service.ts'
import { createDatabase, databaseClock } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import { isoDay, day, shiftDay } from '../../server/data-model/calendar.ts'
import { registerExecutive } from '../../server/executive/router.ts'
import { exportExecutiveRecords } from '../../server/executive/records.ts'
import { executiveRecordsCsv, executiveRecordsProjection, executiveRecordsViewTag } from '../../server/executive/records-projection.ts'
import { executiveRecordsQuery } from '../../server/executive/records-query.ts'
import { latestFrozenWeek } from '../../server/business-director/records-query.ts'
import { CsvLimitFailure } from '../../server/exports/csv.ts'
import type { BusinessRecord, ExecutiveRecords } from '../../src/features/executive/records-contracts.ts'
import { executiveRecordsFilename } from '../../src/features/executive/records-contracts.ts'
import type { ExecutiveDashboard } from '../../src/features/executive/contracts.ts'
import type { BusinessDetail } from '../../src/features/executive/hierarchy-contracts.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)), config = readAuthConfig()
const service = createAuthService(db, createAuth(db, config)), server = createServer(), cookies = new Map<string, string>()
let fixture: Awaited<ReturnType<typeof executiveFixtures>>, base = ''
before(async () => {
  await initializeHistory(db); fixture = await executiveFixtures(db, config, true)
  for (const key of ['executive', 'director']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; '))
  }
  const app = express(), router = express.Router()
  registerExecutive(router, db, service, config); app.use('/api', router); server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/executive`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (path: string, who = 'executive', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
const query = (key = 'normal') => '?week=' + fixture.snapshots.get(key)!.week
async function read<T = ExecutiveRecords>(path = '/performance-records') {
  const response = await get(path); assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store'); return await response.json() as T
}
const rows = async (selection: string) => {
  const first = await read('/performance-records' + selection), all = [...first.records.items]
  for (let page = 2; all.length < first.records.total; page++) all.push(...(await read('/performance-records' + selection + '&page=' + page)).records.items)
  return { first, all }
}
const exportCsv = (selection: string, tag?: string) => get('/performance-records/export.csv' + selection, 'executive', tag ? { 'If-Match': tag } : {})
const value = (value: number) => ({ value, state: 'AVAILABLE' as const }), hidden = { value: null, state: 'WITHHELD' }

test('AC1 latest frozen default does not skip an unpublished week and explicit current, future and weekend periods retain their states', async () => {
  const data = await read()
  assert.deepEqual(data.selection, { kind: 'week', week: data.latestFrozenWeek })
  assert.ok(data.latestFrozenWeek < data.currentWeekStart)
  const current = await read('/performance-records?week=' + data.currentWeekStart)
  assert.equal(current.state, 'INCOMPLETE'); assert.equal(current.availability[0].state, 'CURRENT'); assert.equal(current.records.total, 0)
  const future = await read('/performance-records?week=' + isoDay(shiftDay(day(data.currentWeekStart), 7)))
  assert.equal(future.availability[0].state, 'NOT_OPEN'); assert.equal(future.csv.viewTag, null)
  const weekend = isoDay(shiftDay(day(data.currentWeekStart), 5)), empty = await read(`/performance-records?from=${weekend}&to=${weekend}`)
  assert.equal(empty.state, 'EMPTY_PERIOD'); assert.equal(empty.csv.state, 'EMPTY_PERIOD')
  const stored = await db.workWeek.findUniqueOrThrow({ where: { startsOn: day(fixture.snapshots.get('normal')!.week) } })
  await db.$transaction(async (tx) => {
    assert.notEqual((await latestFrozenWeek(tx, new Date(stored.freezesAt.getTime() - 1))).week, isoDay(stored.startsOn))
    assert.equal((await latestFrozenWeek(tx, stored.freezesAt)).week, isoDay(stored.startsOn))
  })
})
test('AC1,2 frozen records match Dashboard and Businesses and retain captured renamed labels after transfers', async () => {
  const { first, all } = await rows(query()), dashboard = await read<ExecutiveDashboard>('/dashboard' + query())
  assert.equal(first.state, 'COMPLETE'); assert.equal(first.records.total, 30); assert.equal(first.records.items.length, 25)
  for (const record of all) {
    const business = await read<BusinessDetail>(`/businesses/${record.businessId}` + query())
    assert.deepEqual(record.metrics, { employees: business.metrics.employees, submission: business.metrics.submission, completion: business.metrics.completion })
    const chart = dashboard.businesses.items.find((row) => row.businessId === record.businessId)
    if (chart) assert.deepEqual(record.metrics, chart.metrics)
  }
  const selected = `?from=${fixture.snapshots.get('normal')!.week}&to=${fixture.snapshots.get('transfer')!.week}&businessId=${fixture.a.id}`
  const history = await read('/performance-records' + selected)
  assert.deepEqual(history.records.items.map((row) => row.week), [fixture.snapshots.get('transfer')!.week, fixture.snapshots.get('tiny')!.week, fixture.snapshots.get('normal')!.week])
  assert.equal(history.records.items[0].name, `Renamed ${fixture.a.name}`); assert.equal(history.records.items.at(-1)?.name, fixture.a.name)
  assert.equal(history.businesses.find((business) => business.businessId === fixture.a.id)?.name, `Renamed ${fixture.a.name}`)
  assert.deepEqual(history.records.items[0].metrics.employees, value(2))
})
test('AC3 all recorded units participate in release before filtering and incomplete selections keep verified rows', async () => {
  const tiny = await read('/performance-records' + query('tiny') + '&businessId=' + fixture.a.id)
  assert.equal(tiny.state, 'COMPLETE'); assert.deepEqual(tiny.records.items[0].metrics.submission, hidden)
  assert.deepEqual(tiny.records.items[0].metrics.employees, value(7)); assert.equal(tiny.csv.state, 'READY')
  const late = await read('/performance-records' + query('late') + '&businessId=' + fixture.b.id)
  assert.equal(late.state, 'COMPLETE'); assert.deepEqual(late.records.items[0].metrics.completion, hidden)
  for (const key of ['gap', 'damaged', 'conflict', 'directorGap']) {
    const data = await read('/performance-records' + query(key) + '&businessId=' + fixture.empty.id)
    assert.equal(data.state, 'INCOMPLETE', key); assert.equal(data.csv.viewTag, null)
    assert.equal((await exportCsv(query(key), '"anything"')).status, 409)
  }
  const partial = await read(`/performance-records?from=${fixture.snapshots.get('normal')!.week}&to=${fixture.snapshots.get('gap')!.week}`)
  assert.equal(partial.state, 'INCOMPLETE'); assert.ok(partial.records.total >= 90); assert.ok(partial.records.items.length)
})
test('AC4 CSV exports every filtered page in table order, explicit states and formula safe captured labels', async () => {
  const selected = `?from=${fixture.snapshots.get('normal')!.week}&to=${fixture.snapshots.get('transfer')!.week}`, { first, all } = await rows(selected)
  assert.equal(first.state, 'COMPLETE'); assert.equal(all.length, 90)
  const second = await read('/performance-records' + selected + '&page=2')
  assert.equal(first.csv.viewTag, second.csv.viewTag)
  const response = await exportCsv(selected, first.csv.viewTag!)
  assert.equal(response.status, 200); assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8')
  assert.ok(response.headers.get('content-disposition')?.includes(executiveRecordsFilename(first.selection)))
  const csv = readCsv(await response.text())
  assert.deepEqual(csv[0], ['Week starting', 'Business', 'Employees', 'Submission rate', 'Completion rate'])
  assert.equal(csv.length, 91)
  all.forEach((row, index) => {
    const name = /^[\s]*=/.test(row.name ?? '') ? 'Text: ' + row.name : row.name
    assert.deepEqual(csv[index + 1], [row.week, name, String(row.metrics.employees.value), row.metrics.submission.state === 'WITHHELD' ? 'Withheld' : row.metrics.submission.value + '%', row.metrics.completion.value + '%'])
  })
  assert.ok(csv.some((row) => row[1].startsWith('Text: ')))
})
test('AC3,4 a complete empty roster and unknown syntactically valid business support a header only export', async () => {
  for (const selected of [query('zero'), query() + '&businessId=absent-business']) {
    const data = await read('/performance-records' + selected)
    assert.equal(data.state, 'COMPLETE'); assert.equal(data.records.total, 0); assert.equal(data.csv.state, 'READY')
    const response = await exportCsv(selected, data.csv.viewTag!)
    assert.equal(response.status, 200); assert.equal(readCsv(await response.text()).length, 1)
    assert.ok(data.businesses.every((row) => row.businessId !== 'absent-business'))
  }
})
test('AC4 view tags bind actor and exact filters, ignore page and clock, and reject absent or stale preconditions before attachment', async () => {
  const selected = query(), data = await read('/performance-records' + selected)
  assert.equal((await read('/performance-records' + selected)).csv.viewTag, data.csv.viewTag)
  await db.$transaction(async (tx) => {
    const at = await databaseClock(tx), parsed = executiveRecordsQuery('/performance-records' + selected, at, data.latestFrozenWeek), projection = await executiveRecordsProjection(tx, parsed, at)
    const actorId = fixture.people.get('executive')!.id, tag = executiveRecordsViewTag(actorId, parsed, projection)
    assert.equal(tag, data.csv.viewTag)
    assert.notEqual(executiveRecordsViewTag('another-actor', parsed, projection), tag)
    assert.equal(executiveRecordsViewTag(actorId, { ...parsed, page: 2 }, projection), tag)
    const week = projection.weeks[0]
    assert.notEqual(executiveRecordsViewTag(actorId, parsed, { ...projection, weeks: [{ ...week, proof: { ...week.proof!, publicationId: 'changed-proof' } }] }), tag)
    assert.notEqual(executiveRecordsViewTag(actorId, parsed, { ...projection, rows: projection.rows.slice(1) }), tag)
  })
  assert.equal((await exportCsv(selected)).status, 428)
  for (const [path, tag] of [[selected, '"wrong"'], [query('tiny'), data.csv.viewTag!], [selected + '&businessId=' + fixture.a.id, data.csv.viewTag!]]) {
    const response = await exportCsv(path, tag); assert.equal(response.status, 412); assert.equal(response.headers.get('content-disposition'), null)
  }
  await db.business.update({ where: { id: fixture.a.id }, data: { name: `Current rename ${fixture.tag}`, archivedAt: new Date() } })
  assert.equal((await read('/performance-records' + selected)).csv.viewTag, data.csv.viewTag)
})
test('AC4 row and byte bounds protect the exact Executive writer before a download can be attached', () => {
  const row: BusinessRecord = { week: '2026-01-05', businessId: 'b', name: 'Business', metrics: { employees: value(3), submission: value(0), completion: value(0) } }
  assert.throws(() => executiveRecordsCsv(Array.from({ length: 10001 }, () => row)), CsvLimitFailure)
  assert.throws(() => executiveRecordsCsv([{ ...row, name: 'x'.repeat(10 * 1024 * 1024) }]), CsvLimitFailure)
})
test('AC5 reads and exports reject forged selectors and unsupported authority and never include personal or raw inputs', async () => {
  for (const suffix of ['?personId=x', '?businessId=', '?week=2026-12-08', '?page=0', '?page=1&page=2', '?from=2025-01-01&to=2026-01-02']) assert.equal((await get('/performance-records' + suffix)).status, 400, suffix)
  assert.equal((await get('/performance-records', 'anonymous')).status, 401); assert.equal((await get('/performance-records', 'director')).status, 403)
  assert.equal((await get('/performance-records', 'executive', { origin: 'https://elsewhere.invalid' })).status, 403)
  assert.equal((await get('/performance-records', 'executive', { 'If-Match': '"x"' })).status, 400)
  assert.equal((await exportCsv('')).status, 400); assert.equal((await exportCsv(query() + '&page=2', '"x"')).status, 400)
  const data = await read('/performance-records' + query()), response = await exportCsv(query(), data.csv.viewTag!), text = JSON.stringify(data) + await response.text()
  for (const secret of ['ownerId', 'managerId', 'numerator', 'denominator', 'contributors', 'Private delivery', fixture.people.get('a0')!.id, fixture.people.get('a0')!.name]) assert.equal(text.includes(secret), false, secret)
})
test('AC5 a retained actor cannot export after deactivation and the wrapper clears the revoked session', async () => {
  const data = await read('/performance-records' + query()), session = await service.current(new Headers({ cookie: cookies.get('executive')! }))
  assert.ok(session.context && session.internalSessionId)
  const actor = { context: session.context, sessionId: session.internalSessionId }
  await db.user.update({ where: { id: fixture.people.get('executive')!.id }, data: { accountStatus: 'INACTIVE', deactivatedAt: new Date() } })
  await assert.rejects(exportExecutiveRecords(db, actor, '/performance-records/export.csv' + query(), data.csv.viewTag!), { status: 401 })
  const response = await exportCsv(query(), data.csv.viewTag!)
  assert.equal(response.status, 401); assert.equal(response.headers.get('content-disposition'), null)
  assert.ok(response.headers.getSetCookie().some((cookie) => /Max-Age=0|1970/i.test(cookie)))
})
