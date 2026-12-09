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
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { monday } from '../../server/employee/calendar.ts'
import { initializeHistory } from '../../server/employee/history-capture.ts'
import { registerExecutive } from '../../server/executive/router.ts'
import { readExecutiveDashboard } from '../../server/executive/dashboard.ts'
import { executiveReporting } from '../../server/executive/reporting.ts'
import { releaseRange } from '../../server/executive/release.ts'
import { addMember, addTask, emptyCohort, unitKey } from '../../server/executive/cohorts.ts'
import type { GroupWeek } from '../../server/executive/cohorts.ts'
import { directorReporting, metrics } from '../../server/business-director/reporting.ts'
import type { ExecutiveDashboard, Figure } from '../../src/features/executive/contracts.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { historicalFixtures } from '../helpers/historical-fixtures.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)), config = readAuthConfig()
const service = createAuthService(db, createAuth(db, config)), server = createServer(), cookies = new Map<string, string>()
let fixture: Awaited<ReturnType<typeof executiveFixtures>>, base = ''
before(async () => {
  await initializeHistory(db)
  fixture = await executiveFixtures(db, config)
  for (const key of ['executive', 'director']) {
    const result = await service.signIn(fixture.people.get(key)!.email, fixture.password, new Headers({ origin: config.origin }))
    cookies.set(key, result.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; '))
  }
  const app = express(), router = express.Router()
  registerExecutive(router, db, service, config); app.use('/api', router); server.on('request', app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/executive/dashboard`
})
after(async () => {
  if (base) await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const cookie of cookies.values()) await service.signOut(new Headers({ cookie }))
  await db.$disconnect()
})
const query = (key = 'normal') => '?week=' + fixture.snapshots.get(key)!.week
const get = (path = '', who = 'executive', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
async function read(path = '') {
  const response = await get(path)
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as ExecutiveDashboard
}
const available = (value: number): Figure => ({ value, state: 'AVAILABLE' })
const withheld: Figure = { value: null, state: 'WITHHELD' }, unavailable: Figure = { value: null, state: 'UNAVAILABLE' }

test('AC4 zero, one, two and three contributors release independently for rates, count groups and known leave', () => {
  for (const count of [0, 1, 2, 3]) {
    const week: GroupWeek = { start: day('2026-01-05'), freezesAt: day('2026-01-10'), state: 'AVAILABLE', root: emptyCohort('Workforce Group'), businesses: new Map(), units: new Map(), invalidMembership: new Set(), invalidPerformance: new Set() }
    for (let index = 0; index < count; index++) {
      const id = `private-${index}`
      addMember(week, { id, name: 'Private name', businessId: 'business', businessName: 'Business', unitId: 'unit', unitName: 'Unit', days: 5, fullLeave: false })
      addTask(week, { id: `task-${index}`, ownerId: id, seriesId: `series-${index}`, carriedFromId: null, title: 'Private task', activity: 'Private activity', startsOn: week.start, endsOn: week.start, createdAt: week.start, reason: null, status: 'PENDING' })
    }
    const values = releaseRange([week]), hidden = count > 0 && count < 3
    assert.deepEqual(values.employees, available(count))
    assert.deepEqual(values.submission, hidden ? withheld : available(count ? 100 : 0))
    assert.deepEqual(values.completion, hidden ? withheld : available(0))
    assert.deepEqual(values.tasks, hidden ? withheld : available(count))
    for (const member of week.root.members.values()) { member.days = 0; member.fullLeave = true }
    assert.deepEqual(releaseRange([week]).leave, hidden ? withheld : available(count))
  }
})

test('AC1,2,3 closed group figures include missing and zero day employees, and match the underlying shared weighted projection', async () => {
  const data = await read(query())
  assert.deepEqual(data.metrics, { employees: available(10), submission: available(86), completion: available(50) })
  assert.equal(data.businesses.total, 3)
  const a = data.businesses.items.find((row) => row.businessId === fixture.a.id)!, b = data.businesses.items.find((row) => row.businessId === fixture.b.id)!
  assert.deepEqual(a.metrics, { employees: available(7), submission: available(75), completion: available(100) })
  assert.deepEqual(b.metrics, { employees: available(3), submission: available(100), completion: available(0) })
  const at = new Date(data.asOf), start = day(fixture.snapshots.get('normal')!.week)
  await db.$transaction(async (tx) => {
    const reporting = await directorReporting(tx, [start], monday(at), fixture.a.id, at, undefined, true), shared = metrics([...reporting.weeks.values()])
    assert.equal(a.metrics.submission.value, shared.submission); assert.equal(a.metrics.completion.value, shared.completion)
  })
  assert.equal(data.trend.at(-1)?.week, fixture.snapshots.get('normal')!.week)
  assert.deepEqual(data.trend.at(-1)?.submission, data.metrics.submission)
})

test('AC2,3 the release projection keeps recorded unit pairs distinct and deduplicates transferred identities', () => {
  const weeks = ['business-a', 'business-b'].map((businessId, index): GroupWeek => {
    const week: GroupWeek = { start: shiftDay(day('2026-01-05'), index * 7), freezesAt: shiftDay(day('2026-01-10'), index * 7), state: 'AVAILABLE', root: emptyCohort('Workforce Group'), businesses: new Map(), units: new Map(), invalidMembership: new Set(), invalidPerformance: new Set() }
    for (let person = 0; person < 3; person++) addMember(week, { id: `transferred-${person}`, name: 'Private name', businessId, businessName: businessId, unitId: 'recorded-unit', unitName: 'Recorded unit', days: 5, fullLeave: false })
    return week
  })
  assert.deepEqual(releaseRange(weeks).employees, available(3))
  for (const businessId of ['business-a', 'business-b']) {
    assert.deepEqual(releaseRange(weeks, { businessId }).employees, available(3))
    assert.deepEqual(releaseRange(weeks, { unitKey: unitKey(businessId, 'recorded-unit') }).employees, available(3))
  }
  assert.notEqual([...weeks[0].units.keys()][0], [...weeks[1].units.keys()][0])
})

test('AC2,3 transfers count a person once in the group and once per captured business or unit pair in a range', async () => {
  const from = fixture.snapshots.get('normal')!.week, to = fixture.snapshots.get('transfer')!.week
  const data = await read(`?from=${from}&to=${to}`)
  assert.deepEqual(data.metrics.employees, available(10))
  assert.deepEqual(data.businesses.items.find((row) => row.businessId === fixture.a.id)!.metrics.employees, available(7))
  assert.deepEqual(data.businesses.items.find((row) => row.businessId === fixture.b.id)!.metrics.employees, available(8))
  const page2 = await read(`?from=${from}&to=${to}&unitPage=2`)
  const moved = [...data.units.items, ...page2.units.items].filter((row) => [fixture.moving.id, fixture.moved.id].includes(row.unitId))
  assert.equal(moved.length, 2)
  assert.deepEqual(new Set(moved.map((row) => row.businessId)), new Set([fixture.a.id, fixture.b.id]))
  assert.ok(moved.some((row) => row.name === `Main ${fixture.tag}`)); assert.ok(moved.some((row) => row.name === `Moved ${fixture.tag}`))
  assert.ok(moved.every((row) => row.metrics.employees.value === 5))
})

test('AC4 a small child beyond the first unit page withholds matching parents, ranges and trend while unrelated figures remain visible', async () => {
  const data = await read(query('tiny')), second = await read(query('tiny') + '&unitPage=2')
  assert.equal(data.units.items.some((row) => row.unitId === fixture.small.id), false)
  assert.deepEqual(data.metrics.submission, withheld)
  assert.deepEqual(data.metrics.completion, available(50))
  assert.deepEqual(data.metrics.employees, available(10))
  assert.deepEqual(second.units.items.find((row) => row.unitId === fixture.small.id)!.metrics.submission, withheld)
  assert.deepEqual(second.metrics, data.metrics)
  assert.deepEqual(data.trend.at(-1)!.submission, withheld)
  const range = await read(`?from=${fixture.snapshots.get('normal')!.week}&to=${fixture.snapshots.get('tiny')!.week}`)
  assert.deepEqual(range.metrics.submission, withheld)
  assert.deepEqual(range.metrics.completion, available(50))
})

test('AC4 rare task buckets withhold the whole count group without withholding unrelated rates', async () => {
  const at = new Date(), date = day(fixture.snapshots.get('rare')!.week)
  await db.$transaction(async (tx) => {
    const weeks = await executiveReporting(tx, [date], monday(at), at), values = releaseRange(weeks)
    assert.deepEqual(values.tasks, withheld); assert.deepEqual(values.approved, withheld); assert.deepEqual(values.awaitingApproval, withheld)
    assert.deepEqual(values.submission, available(86)); assert.deepEqual(values.completion, available(67))
  })
  const data = await read(query('rare'))
  const text = JSON.stringify(data)
  for (const forbidden of ['contributors', 'denominator', 'numerator', 'ownerId', 'Private delivery', 'Private captured work', 'reviewerName', 'reason', 'taskIds', fixture.people.get('a0')!.id, fixture.people.get('a0')!.name]) assert.equal(text.includes(forbidden), false, forbidden)
  assert.deepEqual(Object.keys(data.metrics).sort(), ['completion', 'employees', 'submission'])
})

test('AC2,5 task damage retains proven headcount and withholds affected figures without presenting partial totals', async () => {
  const data = await read(query('damaged'))
  assert.deepEqual(data.metrics.employees, available(10))
  assert.deepEqual(data.metrics.submission, unavailable); assert.deepEqual(data.metrics.completion, unavailable)
  assert.equal(data.weeks[0].state, 'UNAVAILABLE')
  const b = data.businesses.items.find((row) => row.businessId === fixture.b.id)!
  assert.deepEqual(b.metrics.employees, available(8)); assert.deepEqual(b.metrics.completion, unavailable)
  const range = await read(`?from=${fixture.snapshots.get('transfer')!.week}&to=${fixture.snapshots.get('damaged')!.week}`)
  assert.deepEqual(range.metrics.employees, available(10)); assert.deepEqual(range.metrics.completion, unavailable)
})

test('AC2,5 late approvals preserve close status, and conflicting captured labels never become current names', async () => {
  const late = await read(query('late'))
  assert.deepEqual(late.metrics.completion, withheld)
  assert.deepEqual(late.metrics.submission, available(86))
  assert.equal(JSON.stringify(late).includes('Private delivery'), false)
  const conflict = await read(query('conflict'))
  assert.deepEqual(conflict.metrics.completion, unavailable)
  const second = await read(query('conflict') + '&unitPage=2')
  const row = [...conflict.units.items, ...second.units.items].find((unit) => unit.unitId === fixture.moved.id)!
  assert.equal(row.name, null)
  assert.deepEqual(row.metrics.submission, unavailable)
})

test('AC1,5 verified empty, archive gap, future and weekend periods retain distinct states and stable pages', async () => {
  const zero = await read(query('zero'))
  assert.deepEqual(zero.metrics, { employees: available(0), submission: available(0), completion: available(0) })
  assert.equal(zero.businesses.total, 0)
  const gap = await read(query('gap'))
  assert.deepEqual(gap.metrics.employees, unavailable); assert.deepEqual(gap.metrics.completion, unavailable)
  const current = await read(), next = isoDay(shiftDay(day(current.currentWeekStart), 7)), future = await read('?week=' + next)
  assert.deepEqual(future.metrics.employees, { value: null, state: 'NOT_OPEN' })
  assert.equal(future.trend.at(-1)!.week, current.currentWeekStart)
  const weekend = isoDay(shiftDay(day(current.currentWeekStart), 5)), empty = await read(`?from=${weekend}&to=${weekend}`)
  assert.deepEqual(empty.metrics.employees, available(0)); assert.deepEqual(empty.trend, [])
  const page = await read(query() + '&unitPage=9007199254740991')
  assert.deepEqual(page.units.items, []); assert.deepEqual(page.metrics, (await read(query())).metrics)
})

test('AC2 historical labels and release remain fixed after present directory changes', async () => {
  const before = await read(query('normal'))
  await db.business.update({ where: { id: fixture.a.id }, data: { name: `Renamed current ${fixture.tag}` } })
  const after = await read(query('normal'))
  assert.deepEqual(after.metrics, before.metrics); assert.deepEqual(after.businesses, before.businesses); assert.deepEqual(after.units, before.units)
})

test('AC6 private exact selector guards reject forged scope, other roles, unsupported methods and sessionless reads', async () => {
  for (const path of ['?businessId=foreign', '?unitId=foreign', '?personId=foreign', '?businessPage=0', '?unitPage=1&unitPage=2', '?week=2026-12-08', '?from=2026-01-01', '?from=2025-01-01&to=2026-01-02']) assert.equal((await get(path)).status, 400, path)
  assert.equal((await get('', 'anonymous')).status, 401)
  assert.equal((await get('', 'director')).status, 403)
  assert.equal((await get('', 'executive', { origin: 'https://elsewhere.invalid' })).status, 403)
  assert.equal((await get('', 'executive', { 'If-Match': '"not-allowed"' })).status, 400)
  assert.equal((await fetch(base, { method: 'POST', headers: { cookie: cookies.get('executive')! } })).status, 400)
})

test('AC6 transaction rechecks an old actor and a valid new role returns 403', async () => {
  const session = await service.current(new Headers({ cookie: cookies.get('executive')! }))
  assert.ok(session.context && session.internalSessionId)
  const actor = { context: session.context, sessionId: session.internalSessionId }, person = fixture.people.get('executive')!
  await historicalFixtures(async (tx) => {
    const at = await databaseClock(tx)
    await tx.employmentAssignment.update({ where: { id: person.assignmentId }, data: { effectiveTo: at } })
    await tx.employmentAssignment.create({ data: { userId: person.id, role: 'HR_ADMIN', effectiveFrom: at } })
  })
  await assert.rejects(readExecutiveDashboard(db, actor, base), { status: 403 })
  assert.equal((await get()).status, 403)
})

test('AC6 deactivated identity returns 401 through the wrapper and revokes its session', async () => {
  const person = fixture.people.get('executive')!
  await db.user.update({ where: { id: person.id }, data: { accountStatus: 'INACTIVE', deactivatedAt: new Date() } })
  const response = await get()
  assert.equal(response.status, 401)
  assert.ok(response.headers.getSetCookie().some((cookie) => /Max-Age=0|1970/i.test(cookie)))
  assert.equal(await db.authSession.count({ where: { userId: person.id } }), 0)
})
