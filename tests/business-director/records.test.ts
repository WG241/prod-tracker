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
import { exportRecords } from '../../server/business-director/records.ts'
import { latestFrozenWeek } from '../../server/business-director/records-query.ts'
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { createDatabase, databaseClock } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import type { FrozenRecord, RecordList, RecordRow } from '../../src/features/business-director/records-contracts.ts'
import { recordsFixtures } from '../helpers/records-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'
import { historicalFixtures } from '../helpers/historical-fixtures.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL))
const config = readAuthConfig(), service = createAuthService(db, createAuth(db, config)), server = createServer()
let fixture: Awaited<ReturnType<typeof recordsFixtures>>, base = ''
const cookies = new Map<string, string>()
before(async () => {
  await initializeHistory(db)
  fixture = await recordsFixtures(db, config, true)
  for (const key of ['director', 'otherDirector', 'manager']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '))
  }
  const app = express(), router = express.Router()
  registerBusinessDirector(router, db, service, config)
  app.use('/api', router); server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/business-director/performance-records`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (path = '', who = 'director', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
async function read<T>(path = '') {
  const response = await get(path)
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as T
}
const query = (key: keyof typeof fixture.weeks = 'complete') => `?week=${fixture.weeks[key].week}`
const detail = (key: keyof typeof fixture.weeks = 'complete', person = 'owner') => `/people/${fixture.people.get(person)!.id}/weeks/${fixture.weeks[key].week}`
const csvRow = (row: RecordRow) => [row.week, row.name.startsWith('=') ? `Text: ${row.name}` : row.name, row.unitName, row.managerName, String(row.tasks), String(row.approved), String(row.blocked), row.excluded ? 'Excluded' : `${row.completion}%`]

test('AC1 default resolves the most recent freeze before archive lookup, without jumping to an older complete week', async () => {
  const data = await read<RecordList>()
  assert.equal(data.currentWeekStart, fixture.week)
  assert.equal(data.latestFrozenWeek, isoDay(shiftDay(day(fixture.week), -7)))
  assert.deepEqual(data.selection, { kind: 'week', week: data.latestFrozenWeek })
  assert.equal(data.complete, false)
  assert.equal(data.records.total, 0)
  assert.equal(data.viewTag, null)
  const open = await read<RecordList>('?week=' + fixture.week)
  assert.equal(open.complete, false)
  assert.equal(open.availability[0].state, 'CURRENT')
  assert.deepEqual(open.selection, { kind: 'week', week: fixture.week })
  const stored = await db.workWeek.findUniqueOrThrow({ where: { id: fixture.weeks.complete.weekId } })
  await db.$transaction(async (tx) => {
    assert.equal((await latestFrozenWeek(tx, new Date(stored.freezesAt.getTime() - 1))).week, isoDay(shiftDay(stored.startsOn, -7)))
    assert.equal((await latestFrozenWeek(tx, stored.freezesAt)).week, fixture.weeks.complete.week)
  })
})
test('AC1,2 summaries page every active captured Employee including zero tasks and use all work after a status match', async () => {
  const first = await read<RecordList>(query()), second = await read<RecordList>(query() + '&page=2')
  assert.equal(first.complete, true)
  assert.equal(first.records.total, 31)
  assert.equal(first.records.items.length, 25)
  assert.equal(second.records.items.length, 6)
  assert.equal(first.viewTag, second.viewTag)
  assert.equal(new Set([...first.records.items, ...second.records.items].map((row) => row.personId)).size, 31)
  const owner = first.records.items[0]
  assert.equal(owner.personId, fixture.people.get('owner')!.id)
  assert.deepEqual([owner.tasks, owner.approved, owner.blocked, owner.completion], [27, 1, 0, 4])
  const full = [...first.records.items, ...second.records.items].find((row) => row.personId === fixture.people.get('full')!.id)!
  assert.deepEqual([full.tasks, full.completion, full.excluded], [0, null, true])
  const filtered = await read<RecordList>(query() + '&status=APPROVED')
  assert.equal(filtered.records.total, 1)
  assert.equal(filtered.records.items[0].tasks, 27)
  assert.equal((await read<RecordList>(query() + '&page=9007199254740991')).records.items.length, 0)
})
test('AC1 search uses captured Employee name and unavailable leave filters are rejected explicitly', async () => {
  const search = await read<RecordList>(query() + '&search=' + encodeURIComponent(`  ${fixture.people.get('owner')!.name.toUpperCase()}  `))
  assert.equal(search.records.total, 1)
  assert.equal(search.filters.search, fixture.people.get('owner')!.name.toLowerCase())
  assert.equal((await read<RecordList>(query() + '&search=' + encodeURIComponent(fixture.unit.name))).records.total, 0)
  const blocked = await read<RecordList>(query('blocked') + '&status=BLOCKED')
  assert.deepEqual([blocked.records.total, blocked.records.items[0].blocked], [1, 1])
  const unavailable = await get(query() + '&status=ON_LEAVE')
  assert.equal(unavailable.status, 422)
  assert.equal((await unavailable.json() as { error: { code: string } }).error.code, 'FILTER_UNAVAILABLE')
})
test('AC3 exact frozen drawer retains recorded manager, all tasks, stable task pages and preclose sign off', async () => {
  const first = await read<FrozenRecord>(detail()), second = await read<FrozenRecord>(detail() + '?page=2')
  assert.equal(first.row.managerName, fixture.people.get('manager')!.name)
  assert.equal(first.tasks.total, 27)
  assert.equal(first.tasks.items.length, 25)
  assert.equal(second.tasks.items.length, 2)
  assert.equal(new Set([...first.tasks.items, ...second.tasks.items].map((row) => row.id)).size, 27)
  assert.deepEqual(first.tasks.items[0].review?.decision, 'APPROVE')
  assert.equal(first.tasks.items[0].review?.reviewerName, fixture.people.get('manager')!.name)
  assert.equal(first.tasks.items[0].activity, 'Frozen work')
  assert.equal((await read<FrozenRecord>(detail('complete', 'missing'))).tasks.total, 0)
  assert.equal((await read<FrozenRecord>(detail() + '?page=9007199254740991')).tasks.items.length, 0)
})
test('AC2,3 delayed late outcomes remain separate from frozen counts and disclose no late identity or reason', async () => {
  for (const key of ['lateApprove', 'lateDecline'] as const) {
    const records = await read<RecordList>(query(key) + '&search=' + encodeURIComponent(fixture.people.get('owner')!.name))
    assert.deepEqual([records.records.items[0].approved, records.records.items[0].completion], [0, 0])
    const data = await read<FrozenRecord>(detail(key)), task = data.tasks.items[0]
    assert.equal(task.status, 'AWAITING_APPROVAL')
    assert.equal(task.review?.state, 'PENDING')
    assert.equal(task.review?.reason, null)
    assert.equal(task.review?.reviewerName, null)
    assert.deepEqual(Object.keys(task.lateDecision!).sort(), ['decidedAt', 'decision'])
    assert.equal(task.lateDecision?.decision, key === 'lateApprove' ? 'APPROVE' : 'DECLINE')
  }
})
test('AC4 CSV equals every matching table row in order across pages, with safe text and headers only for zero matches', async () => {
  const first = await read<RecordList>(query()), second = await read<RecordList>(query() + '&page=2')
  const response = await get('/export.csv' + query(), 'director', { 'If-Match': first.viewTag! })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="performance-records-${fixture.weeks.complete.week}.csv"`)
  const text = await response.text(), rows = readCsv(text)
  assert.deepEqual(rows[0], ['Week starting', 'Employee', 'Unit', 'Manager', 'Tasks', 'Approved', 'Blocked', 'Completion'])
  assert.deepEqual(rows.slice(1), [...first.records.items, ...second.records.items].map(csvRow))
  assert.ok(rows.some((row) => row[1] === 'Text: =SUM(1,1)'))
  assert.equal(text.includes(fixture.password), false)
  assert.equal(text.includes(fixture.people.get('owner')!.id), false)
  for (const suffix of ['&status=APPROVED', '&status=ON_HOLD', '&search=no-such-employee']) {
    const filtered = await read<RecordList>(query() + suffix)
    const download = await get('/export.csv' + query() + suffix, 'director', { 'If-Match': filtered.viewTag! })
    assert.equal(download.status, 200)
    assert.deepEqual(readCsv(await download.text()).slice(1), filtered.records.items.map(csvRow))
  }
})
test('AC4 incomplete, empty, open and mixed selections never provide partial attachments', async () => {
  for (const path of [query('partial'), query('missing'), '?week=' + fixture.week, '?from=1999-01-02&to=1999-01-03',
    `?from=${fixture.weeks.complete.week}&to=${fixture.weeks.missing.week}`]) {
    const data = await read<RecordList>(path)
    assert.equal(data.complete, false)
    assert.equal(data.viewTag, null)
    const response = await get('/export.csv' + path, 'director', { 'If-Match': '"obsolete"' })
    assert.equal(response.status, 409)
    assert.equal(response.headers.get('content-disposition'), null)
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'EXPORT_UNAVAILABLE')
  }
  const partial = await read<RecordList>(query('partial') + '&search=' + encodeURIComponent(fixture.people.get('owner')!.name))
  assert.equal(partial.records.total, 1)
  assert.equal(partial.records.items.find((row) => row.personId === fixture.people.get('owner')!.id)?.tasks, null)
  const record = await read<FrozenRecord>(detail('partial'))
  assert.equal(record.complete, false)
  assert.equal(record.tasks.total, 1)
  assert.equal((await get(detail('missing'))).status, 404)
})
test('AC4,5 export preconditions bind the actor, filters and selected archive set but exclude page and clock', async () => {
  const data = await read<RecordList>(query())
  assert.equal((await get('/export.csv' + query())).status, 428)
  for (const [path, tag] of [[query(), '"obsolete"'], [query() + '&status=APPROVED', data.viewTag!], [query('blocked'), data.viewTag!]]) {
    const response = await get('/export.csv' + path, 'director', { 'If-Match': tag })
    assert.equal(response.status, 412)
    assert.equal(response.headers.get('content-disposition'), null)
  }
  assert.equal((await read<RecordList>(query())).viewTag, data.viewTag)
})
test('AC2,3 a decision after publication leaves the complete table, view tag and export unchanged', async () => {
  const before = await read<RecordList>(query('pendingAfter')), stored = fixture.weeks.pendingAfter
  await db.$transaction(async (tx) => {
    const at = await databaseClock(tx)
    await tx.approvalDecision.create({ data: { requestId: stored.requestId, actorId: fixture.people.get('manager')!.id, method: 'HUMAN', decision: 'APPROVE', decidedAt: at } })
    await tx.approvalRequest.update({ where: { id: stored.requestId }, data: { state: 'DECIDED' } })
    await tx.weeklyTask.update({ where: { id: stored.taskId }, data: { status: 'APPROVED', revision: { increment: 1 }, updatedAt: at } })
  })
  const after = await read<RecordList>(query('pendingAfter'))
  assert.deepEqual(after.records, before.records)
  assert.equal(after.viewTag, before.viewTag)
  const drawer = await read<FrozenRecord>(detail('pendingAfter'))
  assert.equal(drawer.tasks.items[0].status, 'AWAITING_APPROVAL')
  assert.equal(drawer.tasks.items[0].lateDecision?.decision, 'APPROVE')
  assert.equal((await get('/export.csv' + query('pendingAfter'), 'director', { 'If-Match': before.viewTag! })).status, 200)
})
test('AC5 reads are private and read only, validate exact selectors and deny another role or business', async () => {
  const before = await db.weeklyTask.count()
  for (const path of ['?page=0', '?status=COMPLETED', '?businessId=foreign', '?week=2026-12-01', '?week=2026-11-23&week=2026-11-23',
    detail() + '?week=' + fixture.weeks.complete.week, '/export.csv', '/export.csv' + query() + '&page=1']) assert.equal((await get(path)).status, 400, path)
  assert.equal((await get('', 'anonymous')).status, 401)
  assert.equal((await get('', 'manager')).status, 403)
  assert.equal((await get(detail(), 'otherDirector')).status, 404)
  assert.equal((await get(`/people/${fixture.people.get('outsider')!.id}/weeks/${fixture.weeks.complete.week}`)).status, 404)
  assert.equal((await get(detail().replace(fixture.people.get('owner')!.id, 'unknown-person'))).status, 404)
  assert.equal((await get(query(), 'director', { Origin: 'https://foreign.invalid' })).status, 403)
  const response = await get(query(), 'director', { 'If-Match': '"not-for-list"' })
  assert.equal(response.status, 400)
  const post = await fetch(base + '/export.csv' + query(), { method: 'POST', headers: { cookie: cookies.get('director')! } })
  assert.equal(post.status, 400)
  assert.equal(await db.weeklyTask.count(), before)
})
test('AC2,5 current employee transfer, deactivation and label changes preserve frozen attribution and the export view', async () => {
  const before = await read<RecordList>(query()), owner = fixture.people.get('owner')!
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: owner.assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: owner.id, role: 'EMPLOYEE', businessId: fixture.other.id, unitId: fixture.outside.id,
      managerId: fixture.people.get('otherManager')!.id, effectiveFrom: at } })
    await tx.user.update({ where: { id: owner.id }, data: { name: 'Present directory label', accountStatus: 'INACTIVE', deactivatedAt: at } })
    await tx.user.update({ where: { id: fixture.people.get('manager')!.id }, data: { name: 'New manager name' } })
    await tx.unit.update({ where: { id: fixture.unit.id }, data: { name: 'Renamed current unit', archivedAt: at } })
  })
  const after = await read<RecordList>(query())
  assert.deepEqual(after.records, before.records)
  assert.equal(after.viewTag, before.viewTag)
  const drawer = await read<FrozenRecord>(detail())
  assert.equal(drawer.row.name, owner.name)
  assert.equal(drawer.row.unitName, fixture.unit.name)
  assert.equal(drawer.tasks.items[0].review?.reviewerName, fixture.people.get('manager')!.name)
  assert.equal((await get('/export.csv' + query(), 'director', { 'If-Match': before.viewTag! })).status, 200)
})
test('AC5 a transferred director cannot reuse an old actor or tag for the former business', async () => {
  const session = await service.current(new Headers({ cookie: cookies.get('director')! }))
  assert.ok(session.context && session.internalSessionId)
  const actor = { context: session.context, sessionId: session.internalSessionId }, old = await read<RecordList>(query())
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: fixture.people.get('director')!.assignmentId }, data: { effectiveTo: at } })
    const business = await tx.business.create({ data: { name: `Transferred director ${fixture.tag}` } })
    await tx.employmentAssignment.create({ data: { userId: actor.context.user.id, role: 'BUSINESS_DIRECTOR', businessId: business.id, effectiveFrom: at } })
  })
  await assert.rejects(exportRecords(db, actor, base + '/export.csv' + query(), old.viewTag!), { status: 403 })
  const response = await get('/export.csv' + query(), 'director', { 'If-Match': old.viewTag! })
  assert.notEqual(response.status, 200)
  assert.equal(response.headers.get('content-disposition'), null)
})
