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
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { createDatabase, databaseClock } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import type { UnitCatalogue, UnitRoster, UnitHistory, UnitTaskDetail } from '../../src/features/business-director/units-contracts.ts'
import { initialUnitsView, monthSelection } from '../../src/features/business-director/units-state.ts'
import { directorFixtures, frozenDirectorWeek } from '../helpers/director-fixtures.ts'
import { historicalFixtures } from '../helpers/historical-fixtures.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL))
const config = readAuthConfig(), service = createAuthService(db, createAuth(db, config)), server = createServer()
let fixture: Awaited<ReturnType<typeof directorFixtures>>, base = ''
const cookies = new Map<string, string>()
const closed = new Map<string, Awaited<ReturnType<typeof frozenDirectorWeek>>>()
before(async () => {
  await initializeHistory(db)
  fixture = await directorFixtures(db, config)
  for (const key of ['director', 'otherDirector', 'manager']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '))
  }
  let start = day('2000-01-03')
  const known = new Set((await db.workWeek.findMany({ select: { startsOn: true } })).map((row) => isoDay(row.startsOn)))
  while ([0, 7, 14, 21, 28, 35, 42, 49].some((offset) => known.has(isoDay(shiftDay(start, offset))))) start = shiftDay(start, 56)
  await historicalFixtures(async (tx) => {
    closed.set('pending', await frozenDirectorWeek(tx, fixture, start, { comments: true }))
    closed.set('approved', await frozenDirectorWeek(tx, fixture, shiftDay(start, 7), { result: 'APPROVE' }))
    closed.set('declined', await frozenDirectorWeek(tx, fixture, shiftDay(start, 14), { result: 'DECLINE' }))
    closed.set('completed', await frozenDirectorWeek(tx, fixture, shiftDay(start, 21), { result: 'APPROVE', decisionBeforeClose: true }))
    closed.set('partial', await frozenDirectorWeek(tx, fixture, shiftDay(start, 28), { extraCorrupt: true }))
    closed.set('missing', await frozenDirectorWeek(tx, fixture, shiftDay(start, 35), { publication: false }))
    const parent = await frozenDirectorWeek(tx, fixture, shiftDay(start, 42), { blocked: true })
    closed.set('parent', parent)
    closed.set('child', await frozenDirectorWeek(tx, fixture, shiftDay(start, 49), { blocked: true, parentId: parent.taskId, seriesId: parent.seriesId }))
  })
  const app = express(), router = express.Router()
  registerBusinessDirector(router, db, service, config)
  app.use('/api', router)
  server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/business-director/units`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (path = '', who = 'director') => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '' } })
async function read<T>(path = '') {
  const response = await get(path)
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as T
}
const person = () => fixture.people.get('owner')!.id
const history = (week: string, suffix = '') => `/${fixture.unit.id}/people/${person()}/history?anchorWeek=${week}&week=${week}${suffix}`
const task = (week: string, id: string) => `/${fixture.unit.id}/people/${person()}/tasks/${id}?week=${week}`

test('AC1 period links reject forged input and Month follows the anchor Monday across year boundaries', () => {
  assert.deepEqual(monthSelection('2025-12-29'), { kind: 'range', from: '2025-12-01', to: '2025-12-31' })
  assert.deepEqual(monthSelection('2024-02-26'), { kind: 'range', from: '2024-02-01', to: '2024-02-29' })
  for (const query of ['week=2026-12-01', 'from=2026-02-30&to=2026-03-02', 'week=2026-11-30&week=2026-11-30', 'businessId=foreign']) {
    assert.ok(initialUnitsView('/business-director/units?' + query).error)
  }
})
test('AC2 live unit summaries and roster include leave, zero tasks and cancelled participation', async () => {
  const data = await read<UnitCatalogue>()
  assert.equal(data.units.total, 2)
  const unit = data.units.items.find((row) => row.unitId === fixture.unit.id)!
  assert.deepEqual([unit.employeeCount, unit.submission, unit.completion, unit.pending], [5, 75, 33, 1])
  const roster = await read<UnitRoster>(`/${fixture.unit.id}`)
  assert.equal(roster.rows.total, 5)
  const row = (key: string) => roster.rows.items.find((item) => item.personId === fixture.people.get(key)!.id)!
  assert.deepEqual([row('owner').participation, row('owner').tasks, row('owner').completion], ['SUBMITTED', 5, 33])
  assert.deepEqual([row('full').participation, row('full').excluded], ['ON_LEAVE', true])
  assert.equal(row('missing').participation, 'NOT_SUBMITTED')
  assert.deepEqual([row('cancelled').participation, row('cancelled').tasks, row('cancelled').completion], ['SUBMITTED', 1, 0])
  assert.deepEqual((await read<UnitCatalogue>('?page=9007199254740991')).units.items, [])
  assert.deepEqual((await read<UnitRoster>(`/${fixture.unit.id}?page=9007199254740991`)).rows.items, [])
})
test('AC3 history requires an independently authorized anchor and supports genuinely empty results', async () => {
  const data = await read<UnitHistory>(history(fixture.week))
  assert.equal(data.tasks.total, 5)
  assert.equal(data.anchorWeek, fixture.week)
  const completed = await read<UnitHistory>(history(fixture.week, '&status=APPROVED'))
  assert.equal(completed.tasks.total, 1)
  assert.equal(completed.tasks.items[0].status, 'APPROVED')
  const empty = await read<UnitHistory>(history(fixture.week, '&status=PENDING'))
  assert.equal(empty.tasks.total, 0)
  const range = await read<UnitHistory>(`/${fixture.unit.id}/people/${person()}/history?anchorWeek=${fixture.week}&from=1999-01-02&to=1999-01-03`)
  assert.deepEqual(range.tasks.items, [])
  assert.equal(range.complete, true)
})
test('AC4 exact current details retain 4001 character activity and page read only comments', async () => {
  await db.$transaction(async (tx) => {
    for (let index = 0; index < 26; index++) await tx.taskComment.create({ data: { weeklyTaskId: fixture.pendingId,
      authorId: fixture.people.get('manager')!.id, body: `Director comment ${index}`, createdAt: new Date(Date.now() - 10000 + index) } })
  })
  const data = await read<UnitTaskDetail>(task(fixture.week, fixture.pendingId))
  assert.equal(data.task.activity.length, 4001)
  assert.equal(data.frozen, false)
  assert.equal(data.review?.state, 'PENDING')
  assert.equal(data.comments.total, 26)
  assert.equal(data.comments.items.length, 25)
  assert.equal((await read<UnitTaskDetail>(task(fixture.week, fixture.pendingId) + '&commentPage=2')).comments.items.length, 1)
  assert.deepEqual((await read<UnitTaskDetail>(task(fixture.week, fixture.pendingId) + '&commentPage=9007199254740991')).comments.items, [])
  const mutation = await fetch(base + task(fixture.week, fixture.pendingId), { method: 'POST', headers: { cookie: cookies.get('director')! } })
  assert.equal(mutation.status, 400)
})
test('AC4 frozen details show close status and only the late outcome and time', async () => {
  for (const key of ['approved', 'declined']) {
    const frozen = closed.get(key)!
    const data = await read<UnitTaskDetail>(task(frozen.week, frozen.taskId))
    assert.equal(data.task.status, 'AWAITING_APPROVAL')
    assert.equal(data.review?.state, 'PENDING')
    assert.equal(data.review?.reason, null)
    assert.equal(data.review?.reviewerName, null)
    assert.deepEqual(Object.keys(data.lateDecision!).sort(), ['decidedAt', 'decision'])
    assert.equal(data.lateDecision?.decision, key === 'approved' ? 'APPROVE' : 'DECLINE')
    const roster = await read<UnitRoster>(`/${fixture.unit.id}?week=${frozen.week}`)
    assert.equal(roster.unit.pending, 1)
    assert.equal(roster.unit.completion, 0)
    assert.equal(roster.rows.items.find((row) => row.personId === fixture.people.get('full')!.id)?.participation, 'UNAVAILABLE')
  }
  const frozen = closed.get('pending')!
  const data = await read<UnitTaskDetail>(task(frozen.week, frozen.taskId))
  assert.deepEqual(data.comments.items.map((row) => row.body), ['Visible before close'])
  const completed = closed.get('completed')!
  assert.equal((await read<UnitHistory>(history(completed.week, '&status=APPROVED'))).tasks.total, 1)
})
test('AC5 incomplete published weeks retain independently proven rows and valid task details', async () => {
  const frozen = closed.get('partial')!
  const data = await read<UnitRoster>(`/${fixture.unit.id}?week=${frozen.week}`)
  assert.equal(data.complete, false)
  assert.equal(data.unit.employeeCount, null)
  assert.equal(data.unit.submission, null)
  assert.equal(data.rows.total, 5)
  assert.equal(data.rows.items.find((row) => row.personId === person())?.tasks, null)
  const historyData = await read<UnitHistory>(history(frozen.week))
  assert.equal(historyData.complete, false)
  assert.equal(historyData.tasks.total, 1)
  assert.equal((await read<UnitTaskDetail>(task(frozen.week, frozen.taskId))).task.id, frozen.taskId)
  const corrupt = await db.historyTaskSnapshot.findFirstOrThrow({ where: { historyWeekId: frozen.archiveId, title: 'Missing required review' } })
  assert.equal((await get(task(frozen.week, corrupt.id))).status, 503)
  const missing = closed.get('missing')!
  assert.equal((await get(task(missing.week, missing.taskId))).status, 404)
})
test('AC4 carried tasks remain separate exact instances and cannot be opened with another week', async () => {
  const parent = closed.get('parent')!, child = closed.get('child')!
  assert.equal((await read<UnitTaskDetail>(task(parent.week, parent.taskId))).task.id, parent.taskId)
  assert.equal((await read<UnitTaskDetail>(task(child.week, child.taskId))).task.id, child.taskId)
  assert.equal((await get(task(parent.week, child.taskId))).status, 404)
})
test('AC6 malformed selectors and unauthorized identifiers fail without exposing foreign content', async () => {
  for (const path of ['?page=0', '?unitId=other', '?week=2026-12-01', '?from=2026-01-01', '?from=2026-01-01&to=2027-01-02',
    `/${fixture.unit.id}/people/${person()}/history`, history(fixture.week, '&status=COMPLETED'), history(fixture.week, '&anchorWeek=' + fixture.week),
    `/${fixture.unit.id}/people/${person()}/tasks/${fixture.pendingId}`, task(fixture.week, fixture.pendingId) + '&from=2026-01-01']) assert.equal((await get(path)).status, 400, path)
  for (const path of [`/${fixture.outside.id}`, `/${fixture.unit.id}/people/${fixture.people.get('outsider')!.id}/history?anchorWeek=${fixture.week}`,
    `/${fixture.empty.id}/people/${person()}/history?anchorWeek=${fixture.week}`, task(fixture.week, 'unknown-task')]) {
    const response = await get(path)
    assert.equal(response.status, 404, path)
    assert.equal((await response.text()).includes(fixture.other.name), false)
  }
  assert.equal((await get('', 'anonymous')).status, 401)
  assert.equal((await get('', 'manager')).status, 403)
  assert.equal((await get(`/${fixture.unit.id}`, 'otherDirector')).status, 404)
})
test('AC5 catalogue, roster and history page stable verified totals without domain writes', async () => {
  await db.$transaction(async (tx) => {
    const at = await databaseClock(tx)
    const tracker = await tx.weeklyTracker.findFirstOrThrow({ where: { userId: person(), weekId: fixture.weekId } })
    for (let index = 0; index < 26; index++) {
      const id = `f22-page-${fixture.tag}-${index}`
      await tx.unit.create({ data: { businessId: fixture.business.id, name: `Page unit ${fixture.tag} ${index}` } })
      await tx.user.create({ data: { id, name: `Page employee ${String(index).padStart(2, '0')}`, email: `${id}@example.invalid`, accountStatus: 'ACTIVE' } })
      await tx.employmentAssignment.create({ data: { userId: id, role: 'EMPLOYEE', businessId: fixture.business.id, unitId: fixture.unit.id,
        managerId: fixture.people.get('manager')!.id, effectiveFrom: at } })
      const series = await tx.taskSeries.create({ data: { ownerId: person() } })
      await tx.weeklyTask.create({ data: { trackerId: tracker.id, ownerId: person(), seriesId: series.id, title: `Paged task ${index}`,
        activity: 'Read only pagination', startsOn: day(fixture.week), endsOn: day(fixture.week), status: 'PENDING' } })
    }
  })
  const before = await db.weeklyTask.count()
  const catalogue = await read<UnitCatalogue>('?page=2')
  assert.equal(catalogue.units.total, 28)
  assert.equal(catalogue.units.items.length, 3)
  const roster = await read<UnitRoster>(`/${fixture.unit.id}?page=2`)
  assert.equal(roster.rows.total, 31)
  assert.equal(roster.rows.items.length, 6)
  const first = await read<UnitHistory>(history(fixture.week))
  const second = await read<UnitHistory>(history(fixture.week, '&page=2'))
  assert.equal(first.tasks.total, 31)
  assert.equal(first.tasks.items.length, 25)
  assert.equal(second.tasks.items.length, 6)
  assert.equal(new Set([...first.tasks.items, ...second.tasks.items].map((row) => row.id)).size, 31)
  assert.deepEqual((await read<UnitHistory>(history(fixture.week))).tasks.items, first.tasks.items)
  assert.equal(await db.weeklyTask.count(), before)
})
test('AC6 transfers and archived units preserve frozen authority without following the person into another business', async () => {
  const frozen = closed.get('pending')!, owner = fixture.people.get('owner')!
  const assignmentId = await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: owner.assignmentId }, data: { effectiveTo: at } })
    return (await tx.employmentAssignment.create({ data: { userId: owner.id, role: 'EMPLOYEE', businessId: fixture.business.id,
      unitId: fixture.empty.id, managerId: fixture.people.get('manager')!.id, effectiveFrom: at } })).id
  })
  assert.equal((await get(history(fixture.week))).status, 404)
  assert.equal((await read<UnitTaskDetail>(task(frozen.week, frozen.taskId))).owner.unitName, fixture.unit.name)
  const range = await read<UnitHistory>(`/${fixture.unit.id}/people/${owner.id}/history?anchorWeek=${frozen.week}&week=${fixture.week}`)
  assert.equal(range.tasks.total, 0)
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: owner.id, role: 'EMPLOYEE', businessId: fixture.other.id,
      unitId: fixture.outside.id, managerId: fixture.people.get('otherManager')!.id, effectiveFrom: at } })
  })
  assert.equal((await get(task(fixture.week, fixture.pendingId))).status, 404)
  await db.unit.update({ where: { id: fixture.unit.id }, data: { archivedAt: new Date() } })
  assert.equal((await get(`/${fixture.unit.id}`)).status, 404)
  assert.equal((await read<UnitTaskDetail>(task(frozen.week, frozen.taskId))).owner.businessName, fixture.business.name)
  assert.equal((await read<UnitRoster>(`/${fixture.unit.id}?week=${frozen.week}`)).unit.name, fixture.unit.name)
})
