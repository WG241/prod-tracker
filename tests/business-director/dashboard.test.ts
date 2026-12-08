import 'dotenv/config'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import express from 'express'
import type { DirectorDashboard } from '../../src/features/business-director/contracts.ts'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { createAuth } from '../../server/auth/provider.ts'
import { createAuthService } from '../../server/auth/service.ts'
import { directorQuery, readDirectorDashboard } from '../../server/business-director/dashboard.ts'
import { registerBusinessDirector } from '../../server/business-director/router.ts'
import { frozenTask } from '../../server/business-director/frozen.ts'
import type { ReportingWeek } from '../../server/business-director/reporting.ts'
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { createDatabase, databaseClock } from '../../server/db.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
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
  for (const key of ['director', 'otherDirector', 'emptyDirector', 'manager', 'owner']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '))
  }
  let start = day('2000-01-03')
  const known = new Set((await db.workWeek.findMany({ select: { startsOn: true } })).map((row) => isoDay(row.startsOn)))
  while ([-14, -7, 0, 7, 14, 21, 28, 35, 42, 49].some((offset) => known.has(isoDay(shiftDay(start, offset))))) start = shiftDay(start, 84)
  await historicalFixtures(async (tx) => {
    closed.set('pending', await frozenDirectorWeek(tx, fixture, start))
    closed.set('approved', await frozenDirectorWeek(tx, fixture, shiftDay(start, 7), { result: 'APPROVE', zero: false }))
    closed.set('declined', await frozenDirectorWeek(tx, fixture, shiftDay(start, 14), { result: 'DECLINE' }))
    closed.set('missing', await frozenDirectorWeek(tx, fixture, shiftDay(start, 21), { publication: false }))
    closed.set('corrupt', await frozenDirectorWeek(tx, fixture, shiftDay(start, 28), { malformed: true }))
    closed.set('positive', await frozenDirectorWeek(tx, fixture, shiftDay(start, 35), { zero: false }))
    const parent = await frozenDirectorWeek(tx, fixture, shiftDay(start, -14), { blocked: true })
    closed.set('parent', parent)
    closed.set('child', await frozenDirectorWeek(tx, fixture, shiftDay(start, -7), { blocked: true, parentId: parent.taskId, seriesId: parent.seriesId }))
    const unavailable = await frozenDirectorWeek(tx, fixture, shiftDay(start, 42), { blocked: true, publication: false })
    closed.set('unavailableParent', unavailable)
    closed.set('unprovenChild', await frozenDirectorWeek(tx, fixture, shiftDay(start, 49), { blocked: true, parentId: unavailable.taskId, seriesId: unavailable.seriesId }))
  })
  const app = express(), router = express.Router()
  registerBusinessDirector(router, db, service, config)
  app.use('/api', router)
  server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/business-director/dashboard`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const get = (query = '', who = 'director') => fetch(base + query, { headers: { cookie: cookies.get(who) ?? '' } })
async function dashboard(query = '', who = 'director') {
  const result = await get(query, who)
  assert.equal(result.status, 200)
  return await result.json() as DirectorDashboard
}

test('AC2 selectors reject forged scope, duplicate keys, invalid ranges and unsafe pages', () => {
  const at = new Date('2026-12-04T12:00:00Z')
  assert.deepEqual(directorQuery('/dashboard?from=2026-12-05&to=2026-12-06', at).included, [])
  assert.deepEqual(directorQuery('/dashboard?from=2026-12-04&to=2026-12-07', at).included.map(isoDay), ['2026-11-30', '2026-12-07'])
  assert.equal(directorQuery('/dashboard?week=0001-01-01', at).trend.length, 1)
  for (const value of ['businessId=other', 'unitId=other', 'unitPage=0', 'backlogPage=9007199254740992', 'week=2026-12-01',
    'week=2026-11-30&week=2026-11-30', 'from=2026-01-01&to=2027-01-02', 'from=2026-02-30&to=2026-03-01']) assert.throws(() => directorQuery('/dashboard?' + value, at))
})

test('AC2,3 live counts include missing trackers, partial leave and cancelled participation in one business', async () => {
  const response = await get()
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const data = await response.json() as DirectorDashboard
  assert.equal(data.business.id, fixture.business.id)
  assert.deepEqual(data.metrics, { submission: 75, completion: 33, totalTasks: 4, approved: 1, inProgress: 1, awaitingApproval: 1, peopleOnLeave: 1 })
  assert.equal(data.units.items.length, 2)
  assert.equal(data.units.items.find((row) => row.unitId === fixture.unit.id)?.submission, 75)
  assert.equal(data.units.items.find((row) => row.unitId === fixture.empty.id)?.submission, 0)
  assert.deepEqual(data.trend.at(-1), { week: fixture.week, submission: 75, completion: 33 })
  for (const value of [fixture.other.name, fixture.password, 'example.invalid']) assert.equal(JSON.stringify(data).includes(value), false)
  const other = await dashboard('', 'otherDirector')
  assert.equal(other.business.id, fixture.other.id)
  assert.equal(other.metrics.totalTasks, 0)
  assert.equal(other.backlog.total, 0)
})

test('AC5 pending requests retain permanent routing, long activity and overdue across pagination', async () => {
  const data = await dashboard(), row = data.backlog.items[0]
  assert.equal(data.backlog.total, 1)
  assert.equal(row.reviewerId, fixture.people.get('manager')!.id)
  assert.equal(row.count, 1)
  assert.equal(row.oldestDays, 4)
  assert.equal(row.overdue, true)
  assert.deepEqual(row.target, { unitId: fixture.unit.id, selection: { kind: 'week', week: fixture.week } })
  const far = await dashboard('?backlogPage=9007199254740991&unitPage=9007199254740991')
  assert.deepEqual(far.backlog.items, [])
  assert.equal(far.backlog.overdue, true)
  assert.equal(far.units.total, 2)
})

test('AC3,4 delayed publication preserves close status for both late outcomes and unknown leave', async () => {
  for (const key of ['pending', 'approved', 'declined']) {
    const data = await dashboard(`?week=${closed.get(key)!.week}`)
    assert.equal(data.weeks[0].availability, 'FROZEN', key)
    assert.equal(data.metrics.awaitingApproval, 1, key)
    assert.equal(data.metrics.approved, 0)
    assert.equal(data.metrics.completion, 0)
    assert.equal(data.metrics.submission, key === 'approved' ? 20 : 25)
    assert.equal(data.metrics.peopleOnLeave, key === 'approved' ? 0 : null)
    assert.equal(data.backlog.total, key === 'pending' ? 1 : 0)
  }
  assert.equal((await dashboard(`?week=${closed.get('positive')!.week}`)).metrics.peopleOnLeave, 0)
})

test('AC4 missing publication or invalid review linkage withholds required aggregates', async () => {
  for (const key of ['missing', 'corrupt']) {
    const data = await dashboard(`?week=${closed.get(key)!.week}`)
    assert.equal(data.weeks[0].availability, 'UNAVAILABLE')
    assert.equal(data.metrics.totalTasks, null)
    assert.equal(data.metrics.submission, null)
  }
  const data = await dashboard(`?from=${closed.get('pending')!.week}&to=${closed.get('corrupt')!.week}`)
  assert.equal(data.metrics.submission, null)
  assert.equal(data.metrics.totalTasks, null)
})

test('AC4 weighted ranges and historical, future, outside coverage and empty trend anchors', async () => {
  const data = await dashboard(`?from=${closed.get('pending')!.week}&to=${closed.get('approved')!.week}`)
  assert.equal(data.metrics.submission, 22)
  assert.equal(data.metrics.totalTasks, 2)
  const future = await dashboard('?week=9999-12-27')
  assert.equal(future.weeks[0].availability, 'NOT_OPEN')
  assert.equal(future.metrics.submission, null)
  assert.equal(future.trend.at(-1)?.week, fixture.week)
  const earliest = await db.historyWeekSnapshot.findFirstOrThrow({ orderBy: { startsOn: 'asc' }, select: { startsOn: true } })
  const settings = await db.trackerSettings.findFirstOrThrow({ select: { trackingStartsOn: true } })
  const boundary = settings.trackingStartsOn && settings.trackingStartsOn < earliest.startsOn ? settings.trackingStartsOn : earliest.startsOn
  const outsideWeek = isoDay(shiftDay(boundary, -7 - (boundary.getUTCDay() + 6) % 7))
  const outside = await dashboard(`?week=${outsideWeek}`)
  assert.equal(outside.weeks[0].availability, 'OUTSIDE_COVERAGE')
  assert.equal(outside.metrics.submission, null)
  assert.equal(outside.trend.at(-1)?.week, outsideWeek)
  const weekend = await dashboard('?from=2026-12-05&to=2026-12-06')
  assert.equal(weekend.includedWeeks.length, 0)
  assert.equal(weekend.trend.length, 0)
  assert.equal(weekend.metrics.totalTasks, 0)
})

test('AC2,7 GET is read only and rejects other roles, cross origin and missing sessions', async () => {
  const counts = () => Promise.all([db.workWeek.count(), db.weeklyTracker.count(), db.historyWeekSnapshot.count(), db.approvalDecision.count(), db.auditEvent.count()])
  const before = await counts()
  await dashboard('?week=9999-12-27')
  assert.deepEqual(await counts(), before)
  for (const who of ['manager', 'owner']) assert.equal((await get('', who)).status, 403)
  assert.equal((await get('', 'none')).status, 401)
  assert.equal((await get('?unitId=forged')).status, 400)
  assert.equal((await fetch(base, { headers: { cookie: cookies.get('director')!, origin: 'https://other.invalid' } })).status, 403)
  assert.equal((await fetch(base, { method: 'POST', headers: { cookie: cookies.get('director')! } })).status, 400)
})

test('AC3,4 complete empty businesses have proven zero denominators in live and published weeks', async () => {
  for (const query of ['', `?week=${closed.get('pending')!.week}`]) {
    const data = await dashboard(query, 'emptyDirector')
    assert.equal(data.business.id, fixture.emptyBusiness.id)
    assert.equal(data.metrics.submission, 0)
    assert.equal(data.metrics.completion, 0)
    assert.equal(data.metrics.totalTasks, 0)
    assert.equal(data.metrics.peopleOnLeave, 0)
    assert.equal(data.backlog.total, 0)
  }
})

test('AC6 blockers prove consecutive carry links outside selection and deduplicate a range', async () => {
  const parent = closed.get('parent')!, child = closed.get('child')!
  const one = await dashboard(`?week=${child.week}`)
  assert.equal(one.blockers.total, 1)
  assert.equal(one.blockers.items[0].stale, true)
  assert.equal(one.blockers.items[0].repeated, true)
  const range = await dashboard(`?from=${parent.week}&to=${child.week}`)
  assert.equal(range.blockers.total, 1)
  assert.equal(range.blockers.items[0].id, child.taskId)
  const unknown = await dashboard(`?week=${closed.get('unprovenChild')!.week}`)
  assert.equal(unknown.blockers.items[0].stale, true)
  assert.equal(unknown.blockers.items[0].repeated, false)
})

test('AC3 unexplained post freeze edits, deletion, creation or newer attempts invalidate close evidence', async () => {
  const closedWeek = closed.get('positive')!
  const stored = await db.workWeek.findUniqueOrThrow({ where: { id: closedWeek.weekId } })
  const saved = await db.historyTaskSnapshot.findUniqueOrThrow({ where: { id: closedWeek.taskId }, include: { reviews: true } })
  const source = await db.weeklyTask.findUniqueOrThrow({ where: { id: saved.id }, include: { tracker: true, approvals: { orderBy: { attemptNumber: 'desc' }, include: { decision: true } } } })
  const week: ReportingWeek = { start: stored.startsOn, stored, freezesAt: stored.freezesAt, availability: 'FROZEN', members: new Map(), tasks: [], units: new Map() }
  assert.ok(frozenTask(saved, source, week))
  assert.equal(frozenTask(saved, { ...source, updatedAt: stored.freezesAt }, week), null)
  assert.equal(frozenTask(saved, { ...source, createdAt: stored.freezesAt }, week), null)
  assert.equal(frozenTask(saved, { ...source, deletedAt: stored.freezesAt }, week), null)
  assert.equal(frozenTask(saved, { ...source, activity: 'Unexplained edit' }, week), null)
  assert.equal(frozenTask(saved, { ...source, approvals: [{ ...source.approvals[0], attemptNumber: 2, submittedAt: stored.freezesAt }] }, week), null)
})

test('AC3,5 a post publication decision changes live backlog without changing close figures', async () => {
  const saved = closed.get('pending')!, before = await dashboard(`?week=${closed.get('pending')!.week}`)
  assert.equal(before.backlog.total, 1)
  await db.$transaction(async (tx) => {
    const at = await databaseClock(tx)
    await tx.approvalDecision.create({ data: { requestId: saved.requestId, actorId: fixture.people.get('manager')!.id, method: 'HUMAN', decision: 'APPROVE', decidedAt: at } })
    await tx.approvalRequest.update({ where: { id: saved.requestId }, data: { state: 'DECIDED' } })
    await tx.weeklyTask.update({ where: { id: saved.taskId }, data: { status: 'APPROVED', revision: { increment: 1 }, updatedAt: at } })
  })
  const after = await dashboard(`?week=${saved.week}`)
  assert.deepEqual(after.metrics, before.metrics)
  assert.equal(after.weeks[0].availability, 'FROZEN')
  assert.equal(after.backlog.total, 0)
})

test('AC2 employee transfers preserve recorded business membership and historical unit labels', async () => {
  const saved = closed.get('positive')!, before = await dashboard(`?week=${closed.get('positive')!.week}`)
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx), owner = fixture.people.get('owner')!
    await tx.employmentAssignment.update({ where: { id: owner.assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: owner.id, role: 'EMPLOYEE', businessId: fixture.other.id,
      unitId: fixture.outside.id, managerId: fixture.people.get('otherManager')!.id, effectiveFrom: at } })
    await tx.unit.update({ where: { id: fixture.unit.id }, data: { name: `Renamed unit ${fixture.tag}` } })
  })
  const after = await dashboard(`?week=${saved.week}`)
  assert.deepEqual(after.metrics, before.metrics)
  assert.equal(after.units.items[0].name, fixture.unit.name)
  assert.equal(after.backlog.total, 0)
  const current = await dashboard()
  assert.equal(current.metrics.totalTasks, 0)
  assert.equal(current.backlog.total, 0)
})

test('AC2 a transferred director cannot reuse an old verified actor to retain authority', async () => {
  const session = await service.current(new Headers({ cookie: cookies.get('director')! }))
  assert.ok(session.context && session.internalSessionId)
  const actor = { context: session.context, sessionId: session.internalSessionId }
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    const destination = await tx.business.create({ data: { name: `Transferred director ${fixture.tag}` } })
    await tx.employmentAssignment.update({ where: { id: fixture.people.get('director')!.assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: actor.context.user.id, role: 'BUSINESS_DIRECTOR', businessId: destination.id, effectiveFrom: at } })
  })
  await assert.rejects(readDirectorDashboard(db, actor, '/dashboard'), (error: unknown) => !!error && typeof error === 'object' && 'status' in error && error.status === 403)
})
