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
import { day, isoDay, shiftDay } from '../../server/data-model/calendar.ts'
import { executiveFixtures } from '../helpers/executive-fixtures.ts'
import { readCsv } from '../helpers/read-csv.ts'
import type { ExecutiveRecords } from '../../src/features/executive/records-contracts.ts'

for (const [mode, port] of [['development', 3047], ['production', 3048]] as const) {
  test(`AC1 to AC5 Executive records, complete CSV, recovery and abandoned requests in ${mode}`, { timeout: 300000 }, async () => {
    const base = `http://127.0.0.1:${port}`, target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL), db = createDatabase(target)
    const env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port), BETTER_AUTH_URL: base, EMAIL_MODE: 'off', TELEMETRY_MODE: 'off' }
    const fixture = await executiveFixtures(db, readAuthConfig(env), true), output = `.local/verification/feature27/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), exited = once(app, 'exit')
    let diagnostics = '', browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    const requestTrace: string[] = []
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
      const login = () => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base }, data: { email: fixture.people.get('executive')!.email, password: fixture.password } })
      let signIn = await login(), signInAttempts = 1
      while (signIn.status() === 503 && signInAttempts < 3) { await setTimeout(1000); signIn = await login(); signInAttempts++ }
      assert.equal(signIn.status(), 200, diagnostics)
      const page = await context.newPage(), errors: string[] = []; let downloads = 0
      const phase = async (label: string) => { await writeFile(`${output}/progress.txt`, label); process.stdout.write(`${mode}: ${label}\n`) }
      const bounded = <T,>(promise: Promise<T>, label: string) => Promise.race([promise, setTimeout(20000, undefined, { ref: false }).then(() => { throw new Error(`Timed out: ${label}`) })])
      page.on('pageerror', (error) => errors.push(error.message)); page.on('download', () => { downloads++ })
      page.on('request', (request) => { if (request.url().includes('/api/executive/performance-records')) requestTrace.push(new URL(request.url()).pathname + new URL(request.url()).search) })
      const initial = page.waitForResponse((response) => response.url().includes('/api/executive/performance-records?'))
      await page.goto(base + '/executive/reports')
      const initialData = await (await initial).json() as ExecutiveRecords
      await page.getByRole('heading', { name: 'Reports with the full picture', exact: true }).waitFor()
      await page.getByRole('heading', { name: 'Performance records', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Next week', exact: true }).isDisabled(), true)
      assert.deepEqual(initialData.selection, { kind: 'week', week: initialData.latestFrozenWeek })
      const exportButton = page.getByRole('button', { name: 'Export CSV', exact: true }), table = page.getByRole('table', { name: 'Frozen business records', exact: true })
      const choose = async (from: string, to: string) => {
        await page.getByRole('button', { name: 'Open date range', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
        await dialog.getByLabel('From', { exact: true }).fill(from); await dialog.getByLabel('To', { exact: true }).fill(to)
        const response = page.waitForResponse((value) => value.url().includes('/api/executive/performance-records?') && new URL(value.url()).searchParams.get('from') === from && new URL(value.url()).searchParams.get('to') === to)
        await dialog.getByRole('button', { name: 'Apply range', exact: true }).click()
        const result = await response; assert.equal(result.status(), 200); return await result.json() as ExecutiveRecords
      }
      const from = fixture.snapshots.get('normal')!.week, to = fixture.snapshots.get('transfer')!.week
      const normal = await choose(from, to)
      await page.getByText('Showing 25 of 90 · 25 per page', { exact: true }).waitFor()
      assert.equal(await table.locator('tbody tr').count(), 25); assert.equal(await exportButton.isDisabled(), false)
      await page.setViewportSize({ width: 320, height: 150 })
      await exportButton.focus()
      assert.equal(await exportButton.evaluate((element) => {
        const box = element.getBoundingClientRect(), x = box.left + box.width / 2
        return box.top >= 0 && box.bottom <= innerHeight && [box.top + 1, box.bottom - 1].every((y) => element.contains(document.elementFromPoint(x, y)))
      }), true, 'The focused export control must remain fully visible above any navigation')
      await page.screenshot({ path: `${output}/compact-height-focus.png` })
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.getByRole('button', { name: 'Next record page', exact: true }).click()
      await page.getByText('2 of 4', { exact: true }).waitFor()
      const download = page.waitForEvent('download'); await exportButton.click(); const file = await download
      assert.equal(file.suggestedFilename(), `executive-performance-records-${from}-to-${to}.csv`)
      const csv = readCsv(await readFile((await file.path())!, 'utf8'))
      assert.equal(csv.length, 91); assert.ok(csv.some((row) => row[1].startsWith('Text: ')))
      await page.getByRole('combobox', { name: 'Business', exact: true }).selectOption(fixture.a.id)
      await page.getByText('Showing 3 of 3 · 25 per page', { exact: true }).waitFor()
      assert.equal(await table.getByRole('cell', { name: 'Withheld', exact: true }).count(), 1)
      assert.equal(await page.getByRole('combobox', { name: 'Business', exact: true }).locator('option').count(), 31)
      assert.equal(await table.getByRole('button').count(), 0); assert.equal(await table.getByRole('link').count(), 0)
      await page.screenshot({ path: `${output}/records.png`, fullPage: true })
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.route('**/api/executive/performance-records/export.csv?*', (route) => route.fulfill({ status: 412, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VIEW_CHANGED' } }) }))
      await exportButton.click(); await page.getByRole('button', { name: 'Refresh records', exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      await page.unrouteAll(); await page.getByRole('button', { name: 'Refresh records', exact: true }).click()
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.textContent === 'Export CSV' && !button.disabled))
      await choose(from, fixture.snapshots.get('gap')!.week)
      await page.getByText('Results are incomplete. Counts describe verified business week records only. CSV export is unavailable.', { exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true); assert.ok(await table.locator('tbody tr').count())
      await page.screenshot({ path: `${output}/partial.png`, fullPage: true })
      await phase('partial selection checked')
      const zero = fixture.snapshots.get('zero')!.week
      await choose(zero, zero); await page.getByText('No records match this selection.', { exact: true }).waitFor()
      await phase('complete zero match checked')
      assert.equal(await page.getByRole('combobox', { name: 'Business', exact: true }).inputValue(), fixture.a.id)
      assert.equal(await page.getByRole('option', { name: 'Unavailable selection', exact: true }).count(), 1)
      const emptyDownload = page.waitForEvent('download'); await exportButton.click(); const emptyFile = await emptyDownload
      assert.equal(readCsv(await readFile((await emptyFile.path())!, 'utf8')).length, 1)
      await phase('header only CSV checked')
      const saturday = isoDay(shiftDay(day(from), 5))
      await choose(saturday, saturday); await page.getByText('No workweeks in this period.', { exact: true }).waitFor()
      assert.equal(await exportButton.isDisabled(), true)
      await phase('weekend period checked')
      await choose(from, from); await table.waitFor()
      await phase('single complete week loaded')
      // An export completed after a selection change must never trigger a file.
      let release!: () => void, intercepted!: () => void
      const held = new Promise<void>((resolve) => { release = resolve }); releases.push(release)
      const started = new Promise<void>((resolve) => { intercepted = resolve }), beforeDownload = downloads
      await page.route('**/api/executive/performance-records/export.csv?*', async (route) => { const response = await route.fetch(); intercepted(); await held; await route.fulfill({ response }).catch(() => {}) })
      await exportButton.click(); await bounded(started, 'held CSV request')
      await phase('CSV request held')
      await choose(zero, zero); await page.getByText('No records match this selection.', { exact: true }).waitFor()
      release(); await bounded(page.unrouteAll({ behavior: 'wait' }), 'CSV route cleanup'); assert.equal(downloads, beforeDownload)
      await phase('abandoned CSV checked')
      // Pause a real decoded body, so aborting the HTTP request alone cannot satisfy this check.
      const delayedFrom = fixture.snapshots.get('tiny')!.week
      // Keep this browser script literal so tsx does not inject Node-only function-name helpers.
      await page.evaluate(`(() => {
        const state = window, delayedFrom = ${JSON.stringify(delayedFrom)}
        const original = window.fetch
        let release
        const held = new Promise((resolve) => { release = resolve })
        const gate = { ready: false, release, restore: () => { window.fetch = original } }
        state.executiveRecordsReadGate = gate
        window.fetch = async (...args) => {
          const response = await original(...args), input = args[0]
          const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin)
          if (url.pathname === '/api/executive/performance-records' && url.searchParams.get('from') === delayedFrom) {
            const json = response.json.bind(response)
            response.json = async () => { const value = await json(); gate.ready = true; await held; return value }
          }
          return response
        }
      })()`)
      await page.getByRole('button', { name: 'Open date range', exact: true }).click()
      const picker = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
      await picker.getByLabel('From', { exact: true }).fill(delayedFrom); await picker.getByLabel('To', { exact: true }).fill(delayedFrom)
      await picker.getByRole('button', { name: 'Apply range', exact: true }).click()
      await page.waitForFunction(() => (window as Window & { executiveRecordsReadGate?: { ready: boolean } }).executiveRecordsReadGate?.ready)
      await phase('decoded table body held')
      await choose(zero, zero); await page.getByText('No records match this selection.', { exact: true }).waitFor()
      await page.evaluate(() => {
        const state = window as Window & { executiveRecordsReadGate?: { release: () => void; restore: () => void } }
        state.executiveRecordsReadGate?.release(); state.executiveRecordsReadGate?.restore(); delete state.executiveRecordsReadGate
      })
      assert.equal(await table.count(), 0)
      await phase('abandoned table checked')
      await page.route('**/api/executive/performance-records?*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }) }))
      await page.getByRole('combobox', { name: 'Business', exact: true }).selectOption('')
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      await page.unrouteAll(); await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByText('No records match this selection.', { exact: true }).waitFor()
      await choose(from, to); await table.waitFor()
      const rangeButton = page.getByRole('button', { name: 'Open date range', exact: true })
      await rangeButton.click(); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await rangeButton.evaluate((element) => element === document.activeElement), true)
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
        await page.screenshot({ path: `${output}/${width === 390 ? 'mobile' : 'mobile-320'}.png`, fullPage: true })
        const mobile = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
        assert.deepEqual(mobile.violations.map(({ id }) => id), [])
      }
      assert.deepEqual(errors, [])
      await writeFile(`${output}/browser.json`, JSON.stringify({ mode, signInAttempts, normal: { state: normal.state, total: normal.records.total }, errors, diagnostics }, null, 2))
      await context.close()
    } catch (failure) {
      await writeFile(`${output}/failure.txt`, `${String(failure)}\n${diagnostics}`)
      await writeFile(`${output}/requests.json`, JSON.stringify(requestTrace, null, 2))
      for (const context of browser?.contexts() ?? []) for (const page of context.pages()) await page.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => {})
      throw failure
    } finally { releases.forEach((release) => release()); await browser?.close(); app.kill(); await exited; await db.$disconnect() }
  })
}
