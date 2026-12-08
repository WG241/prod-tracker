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
import { createDatabase } from '../../server/db.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { reportMonthLabel } from '../../src/features/business-director/reports-contracts.ts'
import type { ExecutiveMonthlyReport, ExecutiveReportCatalogue } from '../../src/features/executive/reports-contracts.ts'
import { readCsv } from '../helpers/read-csv.ts'

for (const [mode, port] of [['development', 3049], ['production', 3050]] as const) {
  test(`AC1 to AC6 Executive monthly report, complete outputs, partial recovery and accessible navigation in ${mode}`, { timeout: 360000 }, async () => {
    const base = `http://127.0.0.1:${port}`, target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL), db = createDatabase(target)
    const env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port), BETTER_AUTH_URL: base, EMAIL_MODE: 'off', TELEMETRY_MODE: 'off' }
    const fixture = await executiveFixtures(db, readAuthConfig(env), true, true), output = `.local/verification/feature28/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), exited = once(app, 'exit')
    let diagnostics = '', browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject); app.once('exit', (code) => reject(new Error(`App exited (${code}): ${diagnostics}`)))
    })
    const releases: (() => void)[] = []
    try {
      await ready; browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
      assert.equal((await context.request.get(base + '/api/health')).status(), 200, diagnostics)
      const login = () => context.request.post(base + '/api/auth/sign-in', { headers: { origin: base }, data: { email: fixture.people.get('executive')!.email, password: fixture.password } })
      let signIn = await login(), attempts = 1
      while (signIn.status() === 503 && attempts < 3) { await setTimeout(1000); signIn = await login(); attempts++ }
      assert.equal(signIn.status(), 200, diagnostics)
      const page = await context.newPage(), errors: string[] = [], scans: unknown[] = []
      page.setDefaultTimeout(20000)
      page.on('pageerror', (error) => errors.push(error.message))
      let downloads = 0
      page.on('download', () => { downloads++ })
      await page.addInitScript(() => { window.print = () => {
        const main = document.querySelector('.business-report-print')!
        document.documentElement.dataset.printRows = String(main.querySelectorAll('tbody tr').length)
        document.documentElement.dataset.printShellHidden = String(getComputedStyle(document.getElementById('root')!).display === 'none')
      } })
      const phase = async (label: string) => { process.stdout.write(`${mode}: ${label}\n`); await writeFile(`${output}/progress.txt`, label) }
      const scan = async (label: string) => {
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
        const violations = result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))
        scans.push({ label, violations }); assert.deepEqual(violations, [])
      }
      const initial = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/executive/reports')
      await page.goto(base + '/executive/reports')
      const catalogue = await (await initial).json() as ExecutiveReportCatalogue
      await page.getByRole('heading', { name: 'Monthly reports', exact: true }).waitFor()
      assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1)
      assert.ok(catalogue.latestComplete)
      const latest = await (await context.request.get(`${base}/api/executive/reports/${catalogue.latestComplete.month}`)).json() as ExecutiveMonthlyReport
      await page.getByText(`Latest complete: ${reportMonthLabel(latest.month)}`, { exact: true }).waitFor()
      const downloadEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Aggregate data · CSV', exact: true }).click()
      const file = await downloadEvent, csv = readCsv(await readFile((await file.path())!, 'utf8'))
      assert.equal(file.suggestedFilename(), `executive-report-${latest.month}.csv`); assert.equal(csv.length, latest.businesses.total + 2)
      await phase('latest complete CSV checked')
      const preview = page.getByRole('button', { name: `Preview ${reportMonthLabel(fixture.months[0])}`, exact: true })
      let cataloguePage = 1
      const ordinal = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5))
      const goToMonth = async (month: string) => {
        const targetPage = Math.floor((ordinal(catalogue.reports.items[0].month) - ordinal(month)) / 25) + 1
        while (cataloguePage !== targetPage) {
          const response = page.waitForResponse((value) => new URL(value.url()).pathname === '/api/executive/reports')
          await page.getByRole('button', { name: cataloguePage < targetPage ? 'Next report page' : 'Previous report page', exact: true }).click()
          const result = await response; assert.equal(result.status(), 200)
          const loaded = await result.json() as ExecutiveReportCatalogue
          await page.locator('.reports-catalogue').getByText(`${loaded.reports.page} of ${Math.ceil(loaded.reports.total / 25)}`, { exact: true }).waitFor()
          cataloguePage = loaded.reports.page
        }
      }
      await goToMonth(fixture.months[0])
      await phase('catalogue paged to fixture month')
      await scan('desktop catalogue'); await page.screenshot({ path: `${output}/catalogue.png`, fullPage: true })
      await page.getByRole('button', { name: 'Open date range', exact: true }).click()
      const dates = page.getByRole('dialog', { name: 'Choose a date range', exact: true }), firstWeek = fixture.snapshots.get(`${fixture.months[0]}:0`)!.week
      await dates.getByLabel('From', { exact: true }).fill(firstWeek); await dates.getByLabel('To', { exact: true }).fill(firstWeek)
      const weeklyLoaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/executive/performance-records')
      await dates.getByRole('button', { name: 'Apply range', exact: true }).click(); await weeklyLoaded
      const weeklyBusiness = page.getByRole('combobox', { name: 'Business', exact: true })
      await weeklyBusiness.selectOption(fixture.a.id)
      await page.getByText('Showing 1 of 1 · 25 per page', { exact: true }).waitFor()
      const weeklyValue = await weeklyBusiness.inputValue()
      await preview.focus(); await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Report preview', exact: true })
      await dialog.getByText('Showing 25 of 30 · 25 per page', { exact: true }).waitFor()
      await scan('desktop preview'); await page.screenshot({ path: `${output}/preview.png` })
      assert.equal(await dialog.getByRole('table', { name: 'Business comparison' }).locator('tbody tr').count(), 25)
      await dialog.getByRole('button', { name: 'Next business page', exact: true }).click()
      await dialog.getByText('Showing 5 of 30 · 25 per page', { exact: true }).waitFor()
      const exporting = page.waitForEvent('download'); await dialog.getByRole('button', { name: 'Export CSV', exact: true }).click()
      const fullFile = await exporting, fullCsv = readCsv(await readFile((await fullFile.path())!, 'utf8'))
      assert.equal(fullCsv.length, 32); assert.ok(fullCsv.some((row) => row[2].startsWith('Text: ')))
      await writeFile(`${output}/report.csv`, await readFile((await fullFile.path())!))
      await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.printRows === '30')
      assert.equal(await page.locator('html').getAttribute('data-print-shell-hidden'), 'true')
      const printed = await page.locator('.business-report-print').innerText()
      assert.ok(!printed.includes('Private captured work')); assert.ok(!printed.includes('Executive fixture'))
      await page.pdf({ path: `${output}/report.pdf`, format: 'A4', printBackground: true })
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
      await dialog.waitFor(); assert.equal(await page.locator('.business-report-print').count(), 0)
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      assert.equal(await preview.evaluate((element) => element === document.activeElement), true)
      assert.equal(await weeklyBusiness.inputValue(), weeklyValue)
      await phase('all preview pages, print layout and focus checked')
      await page.getByRole('button', { name: `PDF ${reportMonthLabel(fixture.months[0])}`, exact: true }).click()
      await dialog.getByText('Showing 25 of 30 · 25 per page', { exact: true }).waitFor()
      await page.waitForFunction(() => document.activeElement?.textContent === 'Print / save PDF')
      await page.route(`**/api/executive/reports/${fixture.months[0]}/export.csv`, (route) => route.fulfill({ status: 412, contentType: 'application/json', body: '{"error":{"code":"VIEW_CHANGED"}}' }))
      await dialog.getByRole('button', { name: 'Export CSV', exact: true }).click()
      await dialog.getByRole('button', { name: 'Refresh report', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled(), true)
      await page.unrouteAll(); await dialog.getByRole('button', { name: 'Refresh report', exact: true }).click()
      await page.waitForFunction(() => [...document.querySelectorAll('dialog button')].some((button) => button.textContent === 'Export CSV' && !(button as HTMLButtonElement).disabled))
      let releaseCsv!: () => void, receivedCsv!: () => void
      const csvGate = new Promise<void>((resolve) => { releaseCsv = resolve; releases.push(resolve) }), csvRequested = new Promise<void>((resolve) => { receivedCsv = resolve })
      await page.route(`**/api/executive/reports/${fixture.months[0]}/export.csv`, async (route) => { const response = await route.fetch(); receivedCsv(); await csvGate; await route.fulfill({ response }).catch(() => {}) })
      await dialog.getByRole('button', { name: 'Export CSV', exact: true }).click(); await csvRequested
      await page.keyboard.press('Escape'); releaseCsv(); await page.unrouteAll({ behavior: 'wait' })
      await preview.click(); await dialog.getByText('Showing 25 of 30 · 25 per page', { exact: true }).waitFor()
      // A closed dialog must discard an authorized print response that arrives late.
      let release!: () => void, received!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve; releases.push(resolve) }), requested = new Promise<void>((resolve) => { received = resolve })
      await page.route(`**/api/executive/reports/${fixture.months[0]}/print`, async (route) => { const response = await route.fetch(); received(); await gate; await route.fulfill({ response }).catch(() => {}) })
      await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).click(); await requested
      await page.keyboard.press('Escape'); release(); await page.unrouteAll({ behavior: 'wait' })
      assert.equal(await page.locator('.business-report-print').count(), 0)
      const partial = page.getByRole('button', { name: `Preview ${reportMonthLabel(fixture.months[2])}`, exact: true })
      await goToMonth(fixture.months[2])
      await partial.click(); await dialog.getByRole('heading', { name: 'Workweek availability', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled(), true)
      assert.equal(await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).isDisabled(), true)
      assert.ok(await dialog.getByRole('table', { name: 'Verified weekly group figures' }).locator('tbody tr').count())
      await scan('partial preview'); await page.screenshot({ path: `${output}/partial.png` })
      await page.keyboard.press('Escape')
      await goToMonth(fixture.months[0])
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 }); await preview.click()
        await dialog.getByText('Showing 25 of 30 · 25 per page', { exact: true }).waitFor()
        await scan(`preview ${width}`)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await page.screenshot({ path: `${output}/preview-${width}.png` }); await page.keyboard.press('Escape')
      }
      assert.deepEqual(errors, []); assert.equal(downloads, 2)
      await writeFile(`${output}/results.json`, JSON.stringify({ mode, scans, errors, downloads, printRows: 30, manualNativePdf: 'pending', manualNvdaAndZoom: 'pending' }, null, 2))
      await phase('narrow layouts, stale recovery and late print disposal checked')
    } catch (error) {
      process.stderr.write(String(error) + '\n')
      throw error
    } finally {
      releases.forEach((release) => release()); await browser?.close()
      if (app.exitCode === null) { app.kill(); await exited }
      await db.$disconnect(); if (diagnostics) process.stdout.write(diagnostics + '\n')
    }
  })
}
