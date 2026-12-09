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
import { reportMonthLabel } from '../../src/features/business-director/reports-contracts.ts'
import type { ReportCatalogue } from '../../src/features/business-director/reports-contracts.ts'
import { reportsFixtures } from '../helpers/reports-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'

for (const [mode, port] of [['development', 3033], ['production', 3034]] as const) {
  test(`AC1 to AC7 monthly catalogue, preview, CSV, authorized complete print and cancellation in ${mode}`, { timeout: 300000 }, async () => {
    const base = `http://127.0.0.1:${port}`, target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)
    const db = createDatabase(target), env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target,
      HOST: '127.0.0.1', PORT: String(port), BETTER_AUTH_URL: base, TELEMETRY_MODE: 'off', EMAIL_MODE: 'off' }
    const fixture = await reportsFixtures(db, readAuthConfig(env)), output = `.local/verification/feature24/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(app, 'exit')
    let diagnostics = ''
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject)
      app.once('exit', (code) => reject(new Error(`App exited (${code}): ${diagnostics}`)))
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    const releases: (() => void)[] = []
    try {
      await ready
      browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
      assert.equal((await context.request.get(base + '/api/health')).status(), 200, diagnostics)
      const signIn = () => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base }, data: { email: fixture.people.get('director')!.email, password: fixture.password } })
      let login = await signIn(), signInAttempts = 1
      while (login.status() === 503 && signInAttempts < 3) { await setTimeout(1000); login = await signIn(); signInAttempts++ }
      assert.equal(login.status(), 200, diagnostics)
      const catalogue = await (await context.request.get(`${base}/api/business-director/reports`)).json() as ReportCatalogue
      assert.equal(catalogue.latestComplete?.month, fixture.month)
      const page = await context.newPage(), errors: string[] = []
      let downloads = 0
      page.on('pageerror', (error) => errors.push(error.message)); page.on('download', () => downloads++)
      await page.addInitScript(() => {
        window.print = () => {
          const table = document.querySelector('.business-report-print table')
          document.documentElement.dataset.printRows = String(table?.querySelectorAll('tbody tr').length ?? -1)
          document.documentElement.dataset.printShellHidden = String(getComputedStyle(document.getElementById('root')!).display === 'none')
        }
      })
      await page.goto(`${base}/business-director/reports`)
      await page.getByRole('heading', { name: 'Reports with the full picture', exact: true }).waitFor()
      const raw = page.getByRole('button', { name: 'Raw data · CSV', exact: true })
      await page.getByText(`Latest complete: ${reportMonthLabel(fixture.month)}`, { exact: true }).waitFor()
      const downloading = page.waitForEvent('download')
      await raw.click()
      const file = await downloading, filePath = await file.path()
      assert.equal(file.suggestedFilename(), `business-performance-${fixture.month}.csv`)
      assert.ok(filePath)
      const csv = readCsv(await readFile(filePath, 'utf8')), taskCount = 26 + fixture.weeks.length
      assert.equal(csv.length, taskCount + 1)
      await writeFile(`${output}/report.csv`, await readFile(filePath))
      const preview = page.getByRole('button', { name: `Preview ${reportMonthLabel(fixture.month)}`, exact: true })
      // Use the catalogue's real paging controls, including months with missing history.
      while (!await preview.count()) {
        const response = page.waitForResponse((value) => value.url().includes('/api/business-director/reports?page='))
        await page.getByRole('button', { name: 'Next report page', exact: true }).click()
        await response
      }
      await preview.waitFor({ state: 'visible' })
      await page.screenshot({ path: `${output}/catalogue.png` })
      await preview.click()
      const dialog = page.getByRole('dialog', { name: 'Report preview', exact: true })
      await dialog.getByText(`Showing 25 of ${taskCount} · 25 per page`, { exact: true }).waitFor()
      assert.equal(await dialog.locator('.report-task').count(), 25)
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.screenshot({ path: `${output}/preview.png` })
      await dialog.getByRole('button', { name: 'Next task page', exact: true }).click()
      await dialog.getByText(`Showing ${taskCount - 25} of ${taskCount} · 25 per page`, { exact: true }).waitFor()
      const previewDownload = page.waitForEvent('download')
      await dialog.getByRole('button', { name: 'Export CSV', exact: true }).click()
      const previewFile = await previewDownload, previewPath = await previewFile.path()
      assert.ok(previewPath)
      assert.deepEqual(readCsv(await readFile(previewPath, 'utf8')), csv)
      await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.printRows !== undefined)
      assert.equal(await page.locator('html').getAttribute('data-print-rows'), String(taskCount))
      assert.equal(await page.locator('html').getAttribute('data-print-shell-hidden'), 'true')
      await page.pdf({ path: `${output}/report.pdf`, format: 'A4', printBackground: true })
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
      await dialog.locator('p').filter({ hasText: 'Print dialog opened. Use its controls to save as PDF.' }).waitFor()
      assert.equal(await page.locator('.business-report-print').count(), 0)
      assert.equal(await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).evaluate((el) => el === document.activeElement), true)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await preview.evaluate((el) => el === document.activeElement), true)
      const pdf = page.getByRole('button', { name: `PDF ${reportMonthLabel(fixture.month)}`, exact: true })
      await pdf.click()
      await dialog.getByText(`Showing 25 of ${taskCount} · 25 per page`, { exact: true }).waitFor()
      await page.waitForFunction(() => document.activeElement?.textContent === 'Print / save PDF')
      // Changed evidence must require a fresh preview and never invoke print.
      await page.route(`**/reports/${fixture.month}/print`, (route) => route.fulfill({ status: 412, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VIEW_CHANGED' } }) }))
      await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).click()
      await dialog.getByRole('button', { name: 'Refresh report', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).isDisabled(), true)
      await page.unroute(`**/reports/${fixture.month}/print`)
      await dialog.getByRole('button', { name: 'Refresh report', exact: true }).click()
      await dialog.getByRole('button', { name: 'Refresh report', exact: true }).waitFor({ state: 'hidden' })
      // A completed response after closing the preview cannot open a print view or download.
      let release!: () => void
      const released = new Promise<void>((resolve) => { release = resolve }); releases.push(release)
      let finishRoute!: () => void
      const routeFinished = new Promise<void>((resolve) => { finishRoute = resolve })
      let interceptedResolve!: () => void
      const intercepted = new Promise<void>((resolve) => { interceptedResolve = resolve })
      await page.route(`**/reports/${fixture.month}/print`, async (route) => { try { const response = await route.fetch(); interceptedResolve(); await released; await route.fulfill({ response }).catch(() => {}) } finally { finishRoute() } })
      await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).click()
      await intercepted
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' }); release()
      await routeFinished
      await page.unroute(`**/reports/${fixture.month}/print`)
      assert.equal(await page.locator('.business-report-print').count(), 0)
      const partialPreview = page.getByRole('button', { name: `Preview ${reportMonthLabel(fixture.partial)}`, exact: true })
      await partialPreview.click()
      await dialog.getByText('CSV and PDF are unavailable until every week is verified.', { exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled(), true)
      assert.equal(await dialog.getByRole('button', { name: 'Print / save PDF', exact: true }).isDisabled(), true)
      assert.equal(await dialog.locator('.report-task').count(), 1)
      const refreshing = page.waitForResponse((response) => response.url().includes(`/api/business-director/reports/${fixture.partial}?page=1`))
      await dialog.getByRole('button', { name: 'Refresh report', exact: true }).click()
      assert.equal((await refreshing).status(), 200)
      await dialog.getByText('Showing 1 of 1 · 25 per page', { exact: true }).waitFor()
      await page.screenshot({ path: `${output}/partial.png` })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('button', { name: `PDF ${reportMonthLabel(fixture.partial)}`, exact: true }).isDisabled(), true)
      assert.equal(await page.getByRole('button', { name: `PPT ${reportMonthLabel(fixture.month)} unavailable`, exact: true }).isDisabled(), true)
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      await preview.click()
      await dialog.getByText(`Showing 25 of ${taskCount} · 25 per page`, { exact: true }).waitFor()
      assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
      await page.screenshot({ path: `${output}/mobile-preview.png` })
      await writeFile(`${output}/browser.json`, JSON.stringify({ mode, month: fixture.month, tasks: taskCount, csvRows: csv.length - 1, printRows: taskCount, downloads, errors, diagnostics }, null, 2))
      assert.deepEqual(errors, [])
      await context.close()
    } finally {
      releases.forEach((release) => release())
      await browser?.close()
      app.kill()
      await exited
      await db.$disconnect()
    }
  })
}
