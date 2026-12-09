/// <reference lib="dom" />
import 'dotenv/config'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { createDatabase } from '../../server/db.ts'
import { directorFixtures } from '../helpers/director-fixtures.ts'

for (const [mode, port] of [['development', 3023], ['production', 3024]] as const) {
  test(`AC1 to AC7 Units drill, focus, filters, recovery and actor isolation in ${mode}`, { timeout: 180000 }, async () => {
    const base = `http://127.0.0.1:${port}`
    const target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL), db = createDatabase(target)
    const env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port),
      BETTER_AUTH_URL: base, TELEMETRY_MODE: 'off', EMAIL_MODE: 'off' }
    const fixture = await directorFixtures(db, readAuthConfig(env))
    await db.unit.createMany({ data: Array.from({ length: 26 }, (_, index) => ({ businessId: fixture.business.id, name: `A unit ${String(index).padStart(2, '0')}` })) })
    const output = `.local/verification/feature22/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(app, 'exit')
    let diagnostics = ''
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject)
      app.once('exit', (code) => reject(new Error(`App exited before readiness (${code}): ${diagnostics}`)))
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      await ready
      browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      const signIn = (who: string) => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base },
        data: { email: fixture.people.get(who)!.email, password: fixture.password } })
      let signedIn = await signIn('director')
      for (let attempt = 0; signedIn.status() === 503 && attempt < 2; attempt++) { await setTimeout(1000); signedIn = await signIn('director') }
      assert.equal(signedIn.status(), 200, diagnostics)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${base}/business-director/dashboard`)
      const link = page.getByRole('link', { name: `View unit ${fixture.unit.name}`, exact: true })
      await link.click()
      assert.ok(page.url().includes(`unitId=${fixture.unit.id}`))
      const toggle = page.getByRole('button', { name: new RegExp(fixture.unit.name) })
      await page.getByRole('table', { name: `Employees in ${fixture.unit.name}`, exact: true }).waitFor()
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
      assert.equal(await toggle.count(), 1)
      assert.equal(await toggle.evaluate((element) => element === document.activeElement), true)
      await page.getByText('75%', { exact: true }).waitFor()
      assert.equal(await page.getByText('33%', { exact: true }).first().isVisible(), true)
      assert.equal(await page.getByText('The selected unit is shown above this catalogue page.', { exact: true }).isVisible(), true)
      const roster = page.getByRole('table', { name: `Employees in ${fixture.unit.name}`, exact: true })
      assert.equal(await roster.locator('tbody tr').count(), 5)
      assert.equal(await roster.getByText('On leave', { exact: true }).isVisible(), true)
      assert.equal(await roster.getByText('Not submitted', { exact: true }).isVisible(), true)
      const opener = page.getByRole('button', { name: `View history for ${fixture.people.get('owner')!.name}, ${fixture.week}`, exact: true })
      await opener.click()
      const history = page.getByRole('dialog', { name: `All tasks · ${fixture.people.get('owner')!.name}`, exact: true })
      await history.getByRole('table', { name: `Tasks for ${fixture.people.get('owner')!.name} in this unit`, exact: true }).waitFor()
      assert.equal(await history.locator('tbody tr').count(), 5)
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('APPROVED')
      await history.getByRole('button', { name: `Approved delivery ${fixture.tag}`, exact: true }).waitFor()
      assert.equal(await history.locator('tbody tr').count(), 1)
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('PENDING')
      await history.getByText('No tasks match this period and status.', { exact: true }).waitFor()
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('ALL')
      const task = history.getByRole('button', { name: `Pending delivery ${fixture.tag}`, exact: true })
      await task.click()
      const detail = page.getByRole('dialog', { name: 'Task details', exact: true })
      await detail.getByText('Read-only record', { exact: true }).waitFor()
      await detail.getByRole('heading', { name: `Pending delivery ${fixture.tag}`, exact: true }).waitFor()
      assert.equal(await detail.getByRole('button', { name: /Edit|Approve|Decline|Reply/ }).count(), 0)
      assert.equal(await detail.getByText('A'.repeat(4001), { exact: true }).isVisible(), true)
      const detailScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(detailScan.violations.map(({ id }) => id), [])
      await page.screenshot({ path: `${output}/task.png`, fullPage: true })
      await page.keyboard.press('Escape')
      await history.waitFor()
      assert.equal(await task.evaluate((element) => element === document.activeElement), true, await page.evaluate(() => document.activeElement?.outerHTML))
      const historyRange = history.getByRole('button', { name: 'Date range', exact: true })
      await historyRange.click()
      await page.getByRole('dialog', { name: 'Choose a date range', exact: true }).waitFor()
      assert.equal(await page.getByRole('dialog').count(), 1)
      await page.keyboard.press('Escape')
      await history.waitFor()
      assert.equal(await historyRange.evaluate((element) => element === document.activeElement), true)
      await historyRange.click()
      const picker = page.getByRole('dialog', { name: 'Choose a date range' })
      await picker.getByLabel('From', { exact: true }).fill('1999-01-02')
      await picker.getByLabel('To', { exact: true }).fill('1999-01-03')
      await picker.getByRole('button', { name: 'Apply range', exact: true }).click()
      await history.getByText('No tasks match this period and status.', { exact: true }).waitFor()
      await history.getByRole('button', { name: 'Clear range', exact: true }).click()
      await task.waitFor()
      let releaseHistory!: () => void, historyStarted!: () => void, historyFinished!: () => void
      const historyGate = new Promise<void>((resolve) => { releaseHistory = resolve })
      const historyWaiting = new Promise<void>((resolve) => { historyStarted = resolve })
      const historyDone = new Promise<void>((resolve) => { historyFinished = resolve })
      await page.route('**/people/*/history?*', async (route) => {
        if (new URL(route.request().url()).searchParams.get('status') !== 'BLOCKED') { await route.continue(); return }
        const response = await route.fetch()
        historyStarted()
        await historyGate
        try { await route.fulfill({ response }) } catch { /* The obsolete request may already be cancelled. */ }
        finally { historyFinished() }
      })
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('BLOCKED')
      await historyWaiting
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('PENDING')
      await history.getByText('No tasks match this period and status.', { exact: true }).waitFor()
      releaseHistory()
      await historyDone
      assert.equal(await history.getByRole('button', { name: fixture.blockerTitle, exact: true }).count(), 0)
      await page.unroute('**/people/*/history?*')
      await history.getByRole('combobox', { name: 'Task status' }).selectOption('ALL')
      await task.waitFor()
      await page.screenshot({ path: `${output}/history.png`, fullPage: true })
      await page.keyboard.press('Escape')
      await history.waitFor({ state: 'hidden' })
      assert.equal(await opener.evaluate((element) => element === document.activeElement), true)
      await page.getByRole('combobox', { name: 'Unit period', exact: true }).selectOption('month')
      await page.waitForURL(/from=/)
      await page.getByRole('button', { name: 'Clear range', exact: true }).click()
      await page.waitForURL(/week=/)
      assert.equal(new URL(page.url()).searchParams.get('week'), fixture.week)
      await page.getByRole('button', { name: 'Reset Units', exact: true }).click()
      assert.equal(new URL(page.url()).searchParams.has('unitId'), false)
      assert.equal(await page.getByRole('heading', { level: 1 }).evaluate((element) => element === document.activeElement), true)
      assert.equal(await page.locator('[aria-expanded="true"]').count(), 0)
      await page.goto(`${base}/business-director/units?week=${fixture.week}&unitId=${fixture.unit.id}`)
      await page.getByRole('table', { name: `Employees in ${fixture.unit.name}`, exact: true }).waitFor()
      await page.screenshot({ path: `${output}/units.png`, fullPage: true })
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      await page.screenshot({ path: `${output}/units-narrow.png`, fullPage: true })
      let offline = false, armClock = true
      await page.route('**/api/business-director/units?*', async (route) => {
        if (offline) { await route.abort('failed'); return }
        if (!armClock) { await route.continue(); return }
        const response = await route.fetch()
        const data = await response.json() as { asOf: string; nextChangeAt: string }
        data.nextChangeAt = new Date(Date.parse(data.asOf) + 1500).toISOString()
        await route.fulfill({ response, json: data })
      })
      await page.reload()
      // Strict Mode can abandon its first read. Go offline only after a read reaches the UI.
      await page.getByRole('table', { name: `Employees in ${fixture.unit.name}`, exact: true }).waitFor()
      armClock = false; offline = true
      await page.getByRole('button', { name: 'Reload latest', exact: true }).waitFor()
      assert.equal(await toggle.isVisible(), true)
      offline = false
      await page.getByRole('button', { name: 'Reload latest', exact: true }).click()
      await page.getByRole('button', { name: 'Reload latest', exact: true }).waitFor({ state: 'hidden' })
      let releaseActor!: () => void, actorStarted!: () => void, actorFinished!: () => void, holdActor = true
      const actorGate = new Promise<void>((resolve) => { releaseActor = resolve })
      const actorWaiting = new Promise<void>((resolve) => { actorStarted = resolve })
      const actorDone = new Promise<void>((resolve) => { actorFinished = resolve })
      await page.route('**/api/business-director/units?*', async (route) => {
        if (!holdActor) { await route.continue(); return }
        holdActor = false
        const response = await route.fetch()
        actorStarted()
        await actorGate
        try { await route.fulfill({ response }) } catch { /* Revalidation unmounts the old actor's read. */ }
        finally { actorFinished() }
      })
      await page.reload()
      await actorWaiting
      await context.request.post(`${base}/api/auth/sign-out`, { headers: { origin: base }, data: {} })
      assert.equal((await signIn('otherDirector')).status(), 200)
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      await page.getByRole('button', { name: new RegExp(fixture.outside.name) }).waitFor()
      releaseActor()
      await actorDone
      assert.equal(await toggle.count(), 0)
      assert.equal(await page.getByText(fixture.people.get('owner')!.name, { exact: true }).count(), 0)
      assert.deepEqual(errors, [])
      await writeFile(`${output}/evidence.json`, JSON.stringify({ mode, url: page.url(), runtimeErrors: errors, checks: ['dashboard handoff', 'off page unit', 'participation', 'status filters', 'task detail', 'focus restoration', 'date range origin', 'anchor month', 'breadcrumb reset', 'narrow layout', 'axe', 'stale recovery', 'actor isolation'] }, null, 2))
    } catch (error) {
      await writeFile(`${output}/failure.txt`, `${error instanceof Error ? error.stack : String(error)}\n${diagnostics}`)
      throw error
    } finally {
      await browser?.close()
      if (app.exitCode === null && app.signalCode === null) { app.kill('SIGTERM'); await exited }
      await db.$disconnect()
    }
  })
}
