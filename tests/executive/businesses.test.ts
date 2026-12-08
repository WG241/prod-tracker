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
import { registerExecutive } from '../../server/executive/router.ts'
import type { BusinessDetail, UnitDetail, OrganisationTree } from '../../src/features/executive/hierarchy-contracts.ts'
import type { ExecutiveDashboard } from '../../src/features/executive/contracts.ts'
import { hierarchyLocation, parseHierarchyLocation, hierarchyPreset } from '../../src/features/executive/hierarchy-state.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'

const db = createDatabase(authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)), config = readAuthConfig()
const service = createAuthService(db, createAuth(db, config)), server = createServer(), cookies = new Map<string, string>()
let fixture: Awaited<ReturnType<typeof executiveFixtures>>, base = ''
before(async () => {
  await initializeHistory(db); fixture = await executiveFixtures(db, config)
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
const query = (key = 'normal') => '?week=' + fixture.snapshots.get(key)!.week
const get = (path: string, who = 'executive', headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who) ?? '', ...headers } })
async function read<T>(path: string): Promise<T> {
  const response = await get(path)
  assert.equal(response.status, 200, await response.clone().text()); assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json() as T
}
const value = (number: number) => ({ value: number, state: 'AVAILABLE' }), hidden = { value: null, state: 'WITHHELD' }, unavailable = { value: null, state: 'UNAVAILABLE' }

test('AC1,2 tree and business summaries match the Dashboard release and use captured director labels', async () => {
  const tree = await read<OrganisationTree>('/businesses' + query()), dashboard = await read<ExecutiveDashboard>('/dashboard' + query())
  const a = tree.businesses.items.find((row) => row.businessId === fixture.a.id)!
  assert.deepEqual(a.employees, value(7)); assert.equal(a.unitCount, 28); assert.equal(a.units.items.length, 25)
  assert.deepEqual(a.director, { state: 'AVAILABLE', value: fixture.people.get('historicalDirectorA')!.name })
  const business = await read<BusinessDetail>(`/businesses/${fixture.a.id}` + query())
  assert.deepEqual({ employees: business.metrics.employees, submission: business.metrics.submission, completion: business.metrics.completion }, dashboard.businesses.items.find((row) => row.businessId === fixture.a.id)!.metrics)
  assert.deepEqual(business.metrics.leave, unavailable)
  assert.equal(business.units.total, 28); assert.equal(business.units.items.length, 25)
  assert.deepEqual(business.trend.at(-1)?.submission, business.metrics.submission)
})
test('AC2,5 unit summaries release complete families, and distinguish zero task units from withheld and damaged evidence', async () => {
  const unit = await read<UnitDetail>(`/businesses/${fixture.a.id}/units/${fixture.moving.id}` + query())
  assert.deepEqual(unit.metrics.employees, value(5)); assert.deepEqual(unit.metrics.tasks, value(3)); assert.deepEqual(unit.metrics.approved, value(3))
  assert.deepEqual(unit.metrics.completion, value(100)); assert.deepEqual(unit.metrics.blockedOrDeclined, value(0))
  const zero = await read<UnitDetail>(`/businesses/${fixture.a.id}/units/${fixture.small.id}` + query())
  assert.deepEqual(zero.metrics.employees, value(2)); assert.deepEqual(zero.metrics.tasks, value(0)); assert.deepEqual(zero.metrics.submission, value(0))
  const rare = await read<UnitDetail>(`/businesses/${fixture.b.id}/units/${fixture.unitB.id}` + query('rare'))
  assert.deepEqual(rare.metrics.completion, value(33))
  for (const key of ['tasks', 'approved', 'inProgress', 'awaitingApproval', 'blockedOrDeclined'] as const) assert.deepEqual(rare.metrics[key], hidden)
  const damaged = await read<UnitDetail>(`/businesses/${fixture.b.id}/units/${fixture.moved.id}` + query('damaged'))
  assert.deepEqual(damaged.metrics.employees, value(5)); assert.deepEqual(damaged.metrics.completion, unavailable)
})
test('AC2,5 off page small groups keep the same withheld parent and trend on every page', async () => {
  const a = `/businesses/${fixture.a.id}`, first = await read<BusinessDetail>(a + query('tiny')), second = await read<BusinessDetail>(a + query('tiny') + '&page=2')
  assert.deepEqual(first.metrics.submission, hidden); assert.deepEqual(second.metrics, first.metrics)
  assert.deepEqual(first.trend.at(-1)?.submission, hidden)
  assert.ok(second.units.items.some((row) => row.unitId === fixture.small.id))
  const small = await read<UnitDetail>(`${a}/units/${fixture.small.id}` + query('tiny'))
  assert.deepEqual(small.metrics.submission, hidden); assert.deepEqual(small.metrics.employees, value(2))
  const empty = await read<BusinessDetail>(`/businesses/${fixture.empty.id}` + query())
  assert.equal(empty.units.total, 0); assert.equal(empty.directoryComplete, true); assert.deepEqual(empty.metrics.employees, value(0))
})
test('AC4 closed scopes stay available after archive and mismatched, missing and unproven pairs return the same 404', async () => {
  await db.business.update({ where: { id: fixture.a.id }, data: { archivedAt: new Date() } })
  try {
    const unit = await read<UnitDetail>(`/businesses/${fixture.a.id}/units/${fixture.moving.id}` + query())
    assert.equal(unit.name, fixture.moving.name)
    const invalid = [`/businesses/${fixture.a.id}/units/${fixture.unitB.id}` + query(), '/businesses/missing' + query(), `/businesses/${fixture.a.id}` + query('gap')]
    const errors = []
    for (const path of invalid) { const response = await get(path); assert.equal(response.status, 404); errors.push(await response.json()) }
    assert.deepEqual(errors[0], errors[1]); assert.deepEqual(errors[1], errors[2])
  } finally { await db.business.update({ where: { id: fixture.a.id }, data: { archivedAt: null } }) }
})
test('AC4,5 a known scope plus a missing week keeps safe labels and marks aggregate figures unavailable', async () => {
  const data = await read<BusinessDetail>(`/businesses/${fixture.a.id}?from=${fixture.snapshots.get('normal')!.week}&to=${fixture.snapshots.get('gap')!.week}`)
  assert.equal(data.name, fixture.a.name); assert.equal(data.directoryComplete, false)
  assert.deepEqual(data.metrics.employees, unavailable); assert.deepEqual(data.metrics.submission, unavailable)
  assert.ok(data.weeks.some((week) => week.state === 'UNAVAILABLE'))
})
test('AC1,5 current leadership, proven absence and missing captured director evidence stay distinct', async () => {
  const current = await read<BusinessDetail>(`/businesses/${fixture.a.id}`), unassigned = await read<BusinessDetail>(`/businesses/${fixture.b.id}`)
  assert.deepEqual(current.director, { state: 'AVAILABLE', value: fixture.people.get('director')!.name })
  assert.deepEqual(unassigned.director, { state: 'UNASSIGNED', value: null })
  const historical = await read<BusinessDetail>(`/businesses/${fixture.a.id}` + query('directorGap'))
  assert.deepEqual(historical.director, { state: 'UNAVAILABLE', value: null })
  assert.deepEqual(historical.metrics.employees, value(2)); assert.equal(historical.directoryComplete, false)
})
test('AC4,6 HTTP boundaries reject cross role, anonymous, cross origin and invalid requests without exposing private fields', async () => {
  assert.equal((await get('/businesses', 'anonymous')).status, 401)
  assert.equal((await get('/businesses', 'director')).status, 403)
  assert.equal((await get('/businesses', 'executive', { origin: 'https://elsewhere.invalid' })).status, 403)
  for (const path of ['/businesses?businessId=anything', '/businesses?page=0', '/businesses?page=1&page=2', `/businesses/${fixture.a.id}/units/${fixture.small.id}?page=1`, '/businesses?week=2026-01-06']) assert.equal((await get(path)).status, 400, path)
  const data = await read<OrganisationTree>('/businesses' + query()), text = JSON.stringify(data)
  for (const person of fixture.people.values()) if (person.role !== 'BUSINESS_DIRECTOR') { assert.equal(text.includes(person.id), false); assert.equal(text.includes(person.name), false) }
  assert.equal(text.includes('Private captured work'), false)
  assert.equal(text.includes('managerId'), false); assert.equal(text.includes('ownerId'), false)
})
test('AC3 client handoffs preserve periods, reject ambiguous scope and page links and compute server clock presets', () => {
  const selection = { kind: 'range', from: '2026-10-01', to: '2026-11-01' } as const
  assert.deepEqual(parseHierarchyLocation(hierarchyLocation(selection, 'a', 'unit')), { selection, businessId: 'a', unitId: 'unit', page: 1 })
  for (const path of ['?unitId=u', '?businessId=a&unitId=u&page=1', '?week=2026-12-07&from=2026-12-01&to=2026-12-04', '?businessId=a&businessId=b', '?page=9007199254740992']) assert.ok(parseHierarchyLocation('/executive/businesses' + path).error)
  assert.deepEqual(hierarchyPreset('Last 4 weeks', '2026-12-07', '2026-12-07T12:00:00Z'), { kind: 'range', from: '2026-11-16', to: '2026-12-11' })
  assert.deepEqual(hierarchyPreset('This month', '2026-11-30', '2026-11-30T23:30:00Z'), { kind: 'range', from: '2026-12-01', to: '2026-12-31' })
  assert.deepEqual(hierarchyPreset('Last 3 months', '2026-12-07', '2026-12-07T12:00:00Z'), { kind: 'range', from: '2026-10-01', to: '2026-12-31' })
})
test('AC4 inactive identities are rejected and their sessions are cleared on all hierarchy reads', async () => {
  const person = fixture.people.get('executive')!
  await db.user.update({ where: { id: person.id }, data: { accountStatus: 'INACTIVE', deactivatedAt: new Date() } })
  const response = await get(`/businesses/${fixture.a.id}` + query())
  assert.equal(response.status, 401)
  assert.ok(response.headers.getSetCookie().some((cookie) => /Max-Age=0|1970/i.test(cookie)))
  assert.equal(await db.authSession.count({ where: { userId: person.id } }), 0)
})
