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
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { hierarchyLocation } from '../../src/features/executive/hierarchy-state.ts'

for (const [mode, port] of [['development', 3045], ['production', 3046]] as const) {
  test(`AC1 to AC6 Executive hierarchy, Dashboard handoff, privacy, navigation and recovery in ${mode}`, { timeout: 300000 }, async () => {
    const base = `http://127.0.0.1:${port}`, target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)
    const db = createDatabase(target), env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port), BETTER_AUTH_URL: base, EMAIL_MODE: 'off', TELEMETRY_MODE: 'off' }
    const fixture = await executiveFixtures(db, readAuthConfig(env)), output = `.local/verification/feature26/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(app, 'exit'); let diagnostics = ''
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject); app.once('exit', (code) => reject(new Error(`App exited (${code}): ${diagnostics}`)))
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    const releases: (() => void)[] = []
    try {
      await ready; browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      const health = await context.request.get(`${base}/api/health`)
      assert.equal(health.status(), 200, diagnostics)
      const login = () => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base }, data: { email: fixture.people.get('executive')!.email, password: fixture.password } })
      let signIn = await login(), signInAttempts = 1
      while (signIn.status() === 503 && signInAttempts < 3) { await setTimeout(1000); signIn = await login(); signInAttempts++ }
      assert.equal(signIn.status(), 200, diagnostics)
      const page = await context.newPage(), errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const selection = { kind: 'week', week: fixture.snapshots.get('normal')!.week } as const
      const visit = async (businessId?: string, unitId?: string, pageNumber = 1, key = 'normal') => {
        const path = hierarchyLocation({ kind: 'week', week: fixture.snapshots.get(key)!.week }, businessId, unitId, pageNumber)
        await page.goto(base + path); await page.getByRole('region', { name: 'Performance period', exact: true }).waitFor()
        return path
      }
      await page.goto(`${base}/executive/dashboard`)
      await page.getByRole('button', { name: 'Open date range', exact: true }).click()
      const picker = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
      await picker.getByLabel('From', { exact: true }).fill(selection.week); await picker.getByLabel('To', { exact: true }).fill(selection.week)
      await picker.getByRole('button', { name: 'Apply range', exact: true }).click()
      await page.getByText('Includes 1 whole workweek.', { exact: true }).waitFor()
      await page.locator('.manager-chart-data summary').first().click()
      const businessLink = page.getByRole('table', { name: 'Business comparison data', exact: true }).getByRole('link', { name: fixture.a.name, exact: true })
      await businessLink.focus(); await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: fixture.a.name, exact: true }).waitFor()
      assert.ok(page.url().includes(`from=${selection.week}`)); assert.ok(page.url().includes(`to=${selection.week}`))
      await page.goBack(); await businessLink.waitFor()
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-executive-focus')?.startsWith('dashboard:business:'))
      await page.getByRole('button', { name: 'Next unit comparison page', exact: true }).click()
      const dashboardUnit = page.getByRole('table', { name: 'Executive unit comparison', exact: true }).getByRole('link', { name: fixture.small.name, exact: true })
      await dashboardUnit.waitFor(); await dashboardUnit.focus(); await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: fixture.small.name, exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('unitId'), fixture.small.id)
      assert.equal(new URL(page.url()).searchParams.get('from'), selection.week)
      await page.goBack(); await dashboardUnit.waitFor()
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-executive-focus')?.startsWith('dashboard:unit:'))
      await page.locator('.executive-business-chart').getByRole('link', { name: fixture.a.name, exact: true }).click()
      await page.getByRole('button', { name: 'Next unit page', exact: true }).click()
      const tile = page.getByRole('link', { name: new RegExp(fixture.moving.name) }).filter({ hasText: '5 employees' })
      await tile.waitFor(); await tile.click()
      const unitHeading = page.getByRole('heading', { name: fixture.moving.name, exact: true })
      await unitHeading.waitFor()
      const metric = (label: string) => page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').first()
      assert.equal(await metric('Completion rate').innerText(), '100%'); assert.equal(await metric('People in unit').innerText(), '5')
      await page.getByRole('link', { name: fixture.a.name, exact: true }).click()
      await tile.waitFor(); assert.ok(page.url().includes('page=2'))
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-executive-focus')?.startsWith('tile:'))
      await tile.click(); await unitHeading.waitFor()
      await page.screenshot({ path: `${output}/unit.png`, fullPage: true })
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.getByRole('button', { name: 'Last 4 weeks', exact: true }).click()
      await page.waitForURL((url) => url.searchParams.has('from') && !url.searchParams.has('week') && url.searchParams.get('from') !== selection.week)
      await page.getByRole('region', { name: 'Performance period', exact: true }).waitFor()
      const changed = new URL(page.url()).searchParams.get('from')
      await page.getByRole('link', { name: 'Organisation', exact: true }).click()
      await page.getByRole('heading', { name: 'How the organisation connects', exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('from'), changed)
      // Plain sidebar navigation intentionally returns to the current week.
      await page.getByRole('link', { name: 'Businesses', exact: true }).click()
      await page.waitForURL(base + '/executive/businesses')
      await page.getByRole('region', { name: 'Performance period', exact: true }).waitFor()
      assert.equal(new URL(page.url()).search, '')
      await visit()
      await page.getByText(`Director · ${fixture.people.get('historicalDirectorA')!.name}`, { exact: true }).waitFor()
      const treeScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(treeScan.violations.map(({ id }) => id), [])
      await page.screenshot({ path: `${output}/organisation.png`, fullPage: true })
      await page.getByRole('link', { name: 'Browse more units (28)', exact: true }).click()
      await page.getByRole('link', { name: new RegExp(fixture.small.name) }).filter({ hasText: '2 employees' }).waitFor()
      await page.screenshot({ path: `${output}/business.png`, fullPage: true })
      const businessScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(businessScan.violations.map(({ id }) => id), [])
      await visit(fixture.b.id, fixture.unitB.id, 1, 'rare')
      await page.getByText('Withheld', { exact: true }).first().waitFor()
      assert.equal(await metric('Completion rate').innerText(), '33%')
      assert.equal(await metric('Tasks in period').innerText(), 'Withheld')
      assert.equal(await page.locator('.hierarchy-track i').count(), 0)
      assert.equal(await page.locator('.hierarchy-breakdown [title]').count(), 0)
      const status = page.getByRole('table', { name: 'Status breakdown data', exact: true })
      await page.getByText('View chart data', { exact: true }).last().click()
      assert.equal(await status.getByRole('cell', { name: 'Withheld', exact: true }).count(), 4)
      assert.equal(await page.getByRole('button', { name: /Add employee|Edit|Staff list/i }).count(), 0)
      await page.screenshot({ path: `${output}/withheld.png`, fullPage: true })
      const mismatch = hierarchyLocation(selection, fixture.a.id, fixture.unitB.id)
      await page.goto(base + mismatch)
      await page.getByRole('link', { name: 'Return to Organisation', exact: true }).click()
      await page.getByRole('heading', { name: 'How the organisation connects', exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('week'), selection.week)
      await visit(fixture.a.id, fixture.moving.id)
      // A held old scope cannot replace the destination after back to Organisation.
      let release!: () => void, intercepted!: () => void
      const held = new Promise<void>((resolve) => { release = resolve }); releases.push(release)
      const started = new Promise<void>((resolve) => { intercepted = resolve })
      await page.route('**/api/executive/businesses/**', async (route) => {
        const response = await route.fetch(); intercepted(); await held; await route.fulfill({ response }).catch(() => {})
      })
      await page.getByRole('button', { name: 'This week', exact: true }).click(); await started
      await page.getByRole('link', { name: 'Organisation', exact: true }).click()
      await page.getByRole('heading', { name: 'How the organisation connects', exact: true }).waitFor()
      release(); await page.unrouteAll({ behavior: 'wait' })
      assert.equal(await page.getByRole('heading', { name: fixture.moving.name, exact: true }).count(), 0)
      await page.route('**/api/executive/businesses/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }) }))
      await page.goto(base + hierarchyLocation(selection, fixture.a.id, fixture.moving.id))
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('week'), selection.week)
      await page.unrouteAll()
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByRole('region', { name: 'Performance period', exact: true }).waitFor()
      assert.equal(await metric('People in unit').innerText(), '5')
      await visit(fixture.a.id, fixture.moving.id)
      await page.getByLabel('From', { exact: true }).fill('')
      await page.getByRole('button', { name: 'Apply dates', exact: true }).click()
      const from = page.getByLabel('From', { exact: true })
      assert.equal(await from.getAttribute('aria-invalid'), 'true'); assert.ok(await from.getAttribute('aria-describedby'))
      await page.waitForFunction(() => document.activeElement?.getAttribute('type') === 'date')
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      await page.screenshot({ path: `${output}/mobile.png`, fullPage: true })
      const mobile = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(mobile.violations.map(({ id }) => id), [])
      await writeFile(`${output}/browser.json`, JSON.stringify({ mode, signInAttempts, errors, diagnostics }, null, 2)); assert.deepEqual(errors, [])
      await context.close()
    } catch (failure) {
      await writeFile(`${output}/failure.txt`, `${String(failure)}\n${diagnostics}`)
      for (const context of browser?.contexts() ?? []) for (const page of context.pages()) await page.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => {})
      throw failure
    } finally { releases.forEach((release) => release()); await browser?.close(); app.kill(); await exited; await db.$disconnect() }
  })
}
