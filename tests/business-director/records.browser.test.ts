/// <reference lib="dom" />
import 'dotenv/config'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { authTestDatabase, readAuthConfig } from '../../server/auth/config.ts'
import { isoDay, shiftDay, day } from '../../server/data-model/calendar.ts'
import { createDatabase } from '../../server/db.ts'
import { recordsFixtures } from '../helpers/records-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'

for (const [mode, port] of [['development', 3027], ['production', 3028]] as const) {
  test(`AC1 to AC6 Records, frozen drawer, complete CSV and cancelled downloads in ${mode}`, { timeout: 240000 }, async () => {
    const base = `http://127.0.0.1:${port}`
    const target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL), db = createDatabase(target)
    const env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port),
      BETTER_AUTH_URL: base, TELEMETRY_MODE: 'off', EMAIL_MODE: 'off' }
    const fixture = await recordsFixtures(db, readAuthConfig(env))
    const output = `.local/verification/feature23/${mode}`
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
    const releases: (() => void)[] = []
    try {
      await ready
      browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
      const signIn = (who: string) => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base },
        data: { email: fixture.people.get(who)!.email, password: fixture.password } })
      let signedIn = await signIn('director')
      for (let attempt = 0; signedIn.status() === 503 && attempt < 2; attempt++) { await setTimeout(1000); signedIn = await signIn('director') }
      assert.equal(signedIn.status(), 200, diagnostics)
      const page = await context.newPage(), errors: string[] = []
      let downloads = 0
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('download', () => { downloads++ })
      await page.goto(`${base}/business-director/performance-records`)
      await page.getByRole('heading', { name: 'Performance records', exact: true }).waitFor()
      await page.getByText('No verified records to show. Results are incomplete.', { exact: true }).waitFor()
      const exportButton = page.getByRole('button', { name: 'Export CSV', exact: true })
      assert.equal(await exportButton.isDisabled(), true)
      assert.equal(await page.getByRole('button', { name: 'Next week', exact: true }).isDisabled(), true)
      await page.getByText('This week is still open. Showing the latest frozen week.', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Filters', exact: true }).click()
      assert.equal(await page.getByRole('option', { name: 'On leave', exact: true }).isDisabled(), true)
      const chooseRange = async (from: string, to: string) => {
        await page.getByRole('button', { name: 'Open date range', exact: true }).click()
        const picker = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
        await picker.getByLabel('From', { exact: true }).fill(from)
        await picker.getByLabel('To', { exact: true }).fill(to)
        await picker.getByRole('button', { name: 'Apply range', exact: true }).click()
      }
      const from = fixture.weeks.complete.week, to = isoDay(shiftDay(day(from), 4))
      await chooseRange(from, to)
      const table = page.getByRole('table', { name: 'Frozen employee records', exact: true })
      const opener = page.getByRole('button', { name: `Open frozen record for ${fixture.people.get('owner')!.name}, ${from}`, exact: true })
      await opener.waitFor()
      assert.equal(await table.locator('tbody tr').count(), 25)
      assert.equal(await page.getByRole('navigation', { name: 'record pages' }).getByText('Showing 25 of 31 · 25 per page', { exact: true }).isVisible(), true)
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('APPROVED')
      await page.getByText('Showing 1 of 1 · 25 per page', { exact: true }).waitFor()
      assert.equal(await table.getByRole('cell', { name: '27', exact: true }).isVisible(), true)
      const firstDownload = page.waitForEvent('download')
      await exportButton.click()
      const filteredFile = await firstDownload
      assert.equal(filteredFile.suggestedFilename(), `performance-records-${from}-to-${to}.csv`)
      const filteredPath = await filteredFile.path()
      assert.ok(filteredPath)
      const filteredCsv = readCsv(await readFile(filteredPath, 'utf8'))
      assert.equal(filteredCsv.length, 2)
      assert.deepEqual(filteredCsv[1], [from, fixture.people.get('owner')!.name, fixture.unit.name, fixture.people.get('manager')!.name, '27', '1', '0', '4%'])
      const beforeChangedView = downloads
      await page.route('**/performance-records/export.csv?*', async (route) => { await route.fulfill({ status: 412, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VIEW_CHANGED' } }) }) })
      await exportButton.click()
      await page.getByRole('button', { name: 'Refresh records', exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      assert.equal(downloads, beforeChangedView)
      await page.unroute('**/performance-records/export.csv?*')
      await page.getByRole('button', { name: 'Refresh records', exact: true }).click()
      await page.getByRole('button', { name: 'Refresh records', exact: true }).waitFor({ state: 'hidden' })
      await opener.click()
      const drawer = page.getByRole('dialog', { name: `Frozen record · ${fixture.people.get('owner')!.name}`, exact: true })
      await drawer.getByRole('heading', { name: `Frozen delivery ${fixture.tag}`, exact: true }).waitFor()
      assert.equal(await drawer.getByText('Manager at the time', { exact: true }).isVisible(), true)
      assert.equal(await drawer.getByText('Frozen work', { exact: true }).isVisible(), true)
      assert.equal(await drawer.getByRole('button', { name: /Edit|Reply|Approve|Decline/ }).count(), 0)
      const drawerScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(drawerScan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.screenshot({ path: `${output}/frozen-record.png` })
      await drawer.getByRole('button', { name: 'Next frozen task page', exact: true }).click()
      await drawer.getByRole('heading', { name: 'Additional frozen task 26', exact: true }).waitFor()
      assert.equal(await drawer.getByRole('article').count(), 2)
      // A real 400% zoom check exposed a short viewport, beyond width-only reflow coverage.
      await page.setViewportSize({ width: 320, height: 150 })
      await drawer.locator('.ui-dialog-head').hover()
      await page.mouse.wheel(0, 360)
      await page.waitForFunction(() => document.querySelector('dialog[open]')!.scrollTop > 0)
      const finalTask = drawer.getByRole('heading', { name: 'Additional frozen task 26', exact: true })
      await finalTask.scrollIntoViewIfNeeded()
      assert.equal(await finalTask.evaluate((element) => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight }), true)
      const close = drawer.getByRole('button', { name: 'Close', exact: true })
      await close.scrollIntoViewIfNeeded()
      assert.equal(await close.evaluate((element) => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight }), true)
      await page.screenshot({ path: `${output}/compact-height-drawer.png` })
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      assert.equal(await opener.evaluate((element) => element === document.activeElement), true)
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('ALL')
      await page.getByRole('button', { name: 'Next record page', exact: true }).click()
      await page.getByText('Showing 6 of 31 · 25 per page', { exact: true }).waitFor()
      const allDownload = page.waitForEvent('download')
      await exportButton.click()
      const allFile = await allDownload, allPath = await allFile.path()
      assert.ok(allPath)
      const allCsv = readCsv(await readFile(allPath, 'utf8'))
      assert.equal(allCsv.length, 32)
      assert.equal(new Set(allCsv.slice(1).map((row) => row[1])).size, 31)
      const search = page.getByRole('textbox', { name: 'Search employees', exact: true })
      await search.fill('NO SUCH EMPLOYEE')
      await page.getByText('No records match these filters.', { exact: true }).waitFor()
      const emptyDownload = page.waitForEvent('download')
      await exportButton.click()
      const emptyFile = await emptyDownload, emptyPath = await emptyFile.path()
      assert.ok(emptyPath)
      assert.equal(readCsv(await readFile(emptyPath, 'utf8')).length, 1)
      await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
      await page.getByText('No verified records to show. Results are incomplete.', { exact: true }).waitFor()
      assert.equal(await search.inputValue(), '')
      assert.equal(await page.getByRole('combobox', { name: 'Status', exact: true }).inputValue(), 'ALL')
      await chooseRange(from, to)
      await opener.waitFor()
      await search.fill(fixture.people.get('owner')!.name.toUpperCase())
      await opener.waitFor()
      let releaseFilter!: () => void, filterStarted!: () => void, filterFinished!: () => void
      const filterGate = new Promise<void>((resolve) => { releaseFilter = resolve; releases.push(resolve) })
      const filterWaiting = new Promise<void>((resolve) => { filterStarted = resolve })
      const filterDone = new Promise<void>((resolve) => { filterFinished = resolve })
      await page.route('**/api/business-director/performance-records?*', async (route) => {
        if (new URL(route.request().url()).searchParams.get('status') !== 'BLOCKED') { await route.continue(); return }
        const response = await route.fetch()
        filterStarted(); await filterGate
        try { await route.fulfill({ response }) } catch { /* The superseded read may already be cancelled. */ }
        finally { filterFinished() }
      })
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('BLOCKED')
      await filterWaiting
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('APPROVED')
      await opener.waitFor()
      releaseFilter(); await filterDone
      assert.equal(await table.locator('tbody tr').count(), 1)
      await page.unroute('**/api/business-director/performance-records?*')
      let releaseExport!: () => void, exportStarted!: () => void, exportFinished!: () => void
      const exportGate = new Promise<void>((resolve) => { releaseExport = resolve; releases.push(resolve) })
      const exportWaiting = new Promise<void>((resolve) => { exportStarted = resolve })
      const exportDone = new Promise<void>((resolve) => { exportFinished = resolve })
      await page.route('**/performance-records/export.csv?*', async (route) => {
        const response = await route.fetch()
        exportStarted(); await exportGate
        try { await route.fulfill({ response }) } catch { /* Changing selectors aborts the held attachment. */ }
        finally { exportFinished() }
      })
      const downloadsBeforeChange = downloads
      await exportButton.click(); await exportWaiting
      await search.fill('NO SUCH EMPLOYEE')
      await page.getByText('No records match these filters.', { exact: true }).waitFor()
      releaseExport(); await exportDone
      assert.equal(downloads, downloadsBeforeChange)
      assert.equal(await page.getByText('CSV download ready.', { exact: true }).count(), 0)
      await page.unroute('**/performance-records/export.csv?*')
      await search.fill('')
      await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('ALL')
      await opener.waitFor()
      await page.screenshot({ path: `${output}/records.png` })
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.screenshot({ path: `${output}/records-narrow.png` })
      await chooseRange('1999-01-02', '1999-01-03')
      await page.getByText('No workweeks fall within this period. CSV export is unavailable.', { exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      await chooseRange(from, fixture.weeks.missing.week)
      await page.getByText('Results are incomplete. Counts describe verified records only. CSV export is unavailable.', { exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      await chooseRange(from, to)
      await opener.waitFor()
      let offline = false, armClock = true
      await page.route('**/api/business-director/performance-records?*', async (route) => {
        if (offline) { await route.abort('failed'); return }
        if (!armClock) { await route.continue(); return }
        const response = await route.fetch(), data = await response.json() as { asOf: string; nextChangeAt: string }
        data.nextChangeAt = new Date(Date.parse(data.asOf) + 1500).toISOString()
        armClock = false; offline = true
        await route.fulfill({ response, json: data })
      })
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      await page.getByRole('button', { name: 'Reload latest', exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      assert.equal(await opener.isVisible(), true)
      offline = false
      await page.getByRole('button', { name: 'Reload latest', exact: true }).click()
      await page.getByRole('button', { name: 'Reload latest', exact: true }).waitFor({ state: 'hidden' })
      let releaseActor!: () => void, actorStarted!: () => void, actorFinished!: () => void
      const actorGate = new Promise<void>((resolve) => { releaseActor = resolve; releases.push(resolve) })
      const actorWaiting = new Promise<void>((resolve) => { actorStarted = resolve })
      const actorDone = new Promise<void>((resolve) => { actorFinished = resolve })
      await page.route('**/performance-records/export.csv?*', async (route) => {
        const response = await route.fetch()
        actorStarted(); await actorGate
        try { await route.fulfill({ response }) } catch { /* Actor revalidation cancels private downloads. */ }
        finally { actorFinished() }
      })
      const downloadsBeforeActor = downloads
      await exportButton.click(); await actorWaiting
      await context.request.post(`${base}/api/auth/sign-out`, { headers: { origin: base }, data: {} })
      assert.equal((await signIn('otherDirector')).status(), 200)
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      await page.getByRole('button', { name: new RegExp(fixture.people.get('otherDirector')!.name) }).waitFor()
      await page.getByText('No verified records to show. Results are incomplete.', { exact: true }).waitFor()
      releaseActor(); await actorDone
      assert.equal(downloads, downloadsBeforeActor)
      assert.equal(await opener.count(), 0)
      assert.equal(await page.getByText('CSV download ready.', { exact: true }).count(), 0)
      assert.deepEqual(errors, [])
      await writeFile(`${output}/evidence.json`, JSON.stringify({ mode, runtimeErrors: errors, checks: ['latest frozen default', 'filters', '25 row pagination', 'read only drawer', 'task pagination', 'focus restoration', 'CSV parity across pages', 'empty CSV', 'cancelled stale filters', 'cancelled changed export', 'axe', 'narrow layout', 'incomplete selections', 'stale refresh', 'actor change during download'] }, null, 2))
    } catch (error) {
      await writeFile(`${output}/failure.txt`, `${error instanceof Error ? error.stack : String(error)}\n${diagnostics}`)
      throw error
    } finally {
      for (const release of releases) release()
      await browser?.close()
      if (app.exitCode === null && app.signalCode === null) { app.kill('SIGTERM'); await exited }
      await db.$disconnect()
    }
  })
}
