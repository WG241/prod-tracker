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
import type { ExecutiveDashboard } from '../../src/features/executive/contracts.ts'

for (const [mode, port] of [['development', 3040], ['production', 3041]] as const) {
  test(`AC1 to AC6 Executive dashboard, released charts, period controls, keyboard and recovery in ${mode}`, { timeout: 300000 }, async () => {
    const base = `http://127.0.0.1:${port}`, target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL)
    const db = createDatabase(target), env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port), BETTER_AUTH_URL: base, EMAIL_MODE: 'off', TELEMETRY_MODE: 'off' }
    const fixture = await executiveFixtures(db, readAuthConfig(env)), output = `.local/verification/feature25/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(app, 'exit')
    let diagnostics = ''
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject); app.once('exit', (code) => reject(new Error(`App exited (${code}): ${diagnostics}`)))
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    const releases: (() => void)[] = []
    try {
      await ready
      browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      const login = () => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base }, data: { email: fixture.people.get('executive')!.email, password: fixture.password } })
      let signIn = await login(), signInAttempts = 1
      while (signIn.status() === 503 && signInAttempts < 3) { await setTimeout(1000); signIn = await login(); signInAttempts++ }
      assert.equal(signIn.status(), 200, diagnostics)
      const page = await context.newPage(), errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${base}/executive/dashboard`)
      const heading = page.getByRole('heading', { name: 'Every business. One shared view.', exact: true })
      await heading.waitFor()
      await page.getByRole('table', { name: 'Executive unit comparison', exact: true }).waitFor()
      const periodButton = page.getByRole('button', { name: 'Open date range', exact: true })
      const choose = async (key: string, end?: string) => {
        await periodButton.click()
        const dialog = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
        await dialog.getByLabel('From', { exact: true }).fill(fixture.snapshots.get(key)!.week)
        await dialog.getByLabel('To', { exact: true }).fill(end ?? fixture.snapshots.get(key)!.week)
        const response = page.waitForResponse((value) => value.url().includes('/api/executive/dashboard?') && value.url().includes(`from=${fixture.snapshots.get(key)!.week}`))
        await dialog.getByRole('button', { name: 'Apply range', exact: true }).click()
        const result = await response
        assert.equal(result.status(), 200)
        const data = await result.json() as ExecutiveDashboard
        await page.getByText('Includes 1 whole workweek.', { exact: true }).waitFor({ state: end ? 'hidden' : 'visible' })
        return data
      }
      const metric = (label: string) => page.locator('.manager-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').first()
      const normal = await choose('normal')
      await page.waitForFunction(() => document.querySelector('.manager-metric dd')?.textContent === '10')
      assert.equal(await metric('Submission rate').innerText(), '86%')
      assert.equal(await metric('Completion rate').innerText(), '50%')
      const summaries = page.getByText('View chart data', { exact: true })
      await summaries.nth(0).click(); await summaries.nth(1).click()
      const businessTable = page.getByRole('table', { name: 'Business comparison data', exact: true })
      assert.equal(await businessTable.getByRole('row').filter({ hasText: fixture.a.name }).getByRole('cell', { name: '75%', exact: true }).count(), 1)
      assert.equal(await page.getByRole('table', { name: 'Weekly organisation trend data', exact: true }).getByRole('cell', { name: '86%', exact: true }).count(), 1)
      assert.equal(await businessTable.getByRole('link', { name: fixture.a.name, exact: true }).count(), 1)
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.screenshot({ path: `${output}/dashboard.png`, fullPage: true })
      await choose('tiny')
      await page.waitForFunction(() => [...document.querySelectorAll('.manager-metric')].some((card) => card.querySelector('dt')?.textContent === 'Submission rate' && card.querySelector('dd')?.textContent === 'Withheld'))
      assert.equal(await metric('Total employees').innerText(), '10')
      assert.equal(await metric('Completion rate').innerText(), '50%')
      const unitTable = page.getByRole('table', { name: 'Executive unit comparison', exact: true })
      assert.equal(await unitTable.getByRole('row').filter({ hasText: fixture.small.name }).count(), 0)
      await page.getByRole('button', { name: 'Next unit comparison page', exact: true }).click()
      await unitTable.getByRole('row').filter({ hasText: fixture.small.name }).waitFor()
      assert.equal(await unitTable.getByRole('row').filter({ hasText: fixture.small.name }).getByRole('cell', { name: 'Withheld', exact: true }).count(), 1)
      assert.equal(await metric('Submission rate').innerText(), 'Withheld')
      await page.screenshot({ path: `${output}/withheld-page-two.png` })
      await choose('damaged')
      await page.waitForFunction(() => [...document.querySelectorAll('.manager-metric')].some((card) => card.querySelector('dt')?.textContent === 'Submission rate' && card.querySelector('dd')?.textContent === 'Unavailable'))
      assert.equal(await metric('Total employees').innerText(), '10')
      await choose('zero')
      await page.getByText('No verified businesses to show for this period.', { exact: true }).waitFor()
      assert.equal(await metric('Total employees').innerText(), '0')
      await periodButton.click()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await periodButton.evaluate((el) => el === document.activeElement), true)
      // Decoded responses from an abandoned period must never replace the newly selected zero period.
      let release!: () => void, intercepted!: () => void, finished!: () => void
      const held = new Promise<void>((resolve) => { release = resolve }); releases.push(release)
      const started = new Promise<void>((resolve) => { intercepted = resolve }), completed = new Promise<void>((resolve) => { finished = resolve })
      await page.route('**/api/executive/dashboard?*', async (route) => {
        if (!route.request().url().includes(`from=${fixture.snapshots.get('normal')!.week}`)) { await route.continue(); return }
        try { const response = await route.fetch(); intercepted(); await held; await route.fulfill({ response }).catch(() => {}) } finally { finished() }
      })
      await periodButton.click()
      const picker = page.getByRole('dialog', { name: 'Choose a date range', exact: true })
      await picker.getByLabel('From', { exact: true }).fill(fixture.snapshots.get('normal')!.week)
      await picker.getByLabel('To', { exact: true }).fill(fixture.snapshots.get('normal')!.week)
      await picker.getByRole('button', { name: 'Apply range', exact: true }).click()
      await started
      await choose('zero')
      release(); await completed; await page.unroute('**/api/executive/dashboard?*')
      assert.equal(await metric('Total employees').innerText(), '0')
      // Recovery preserves the selected period and never claims cached data is fresh.
      await page.route('**/api/executive/dashboard?*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }) }))
      await assert.rejects(choose('normal'), { actual: 503 })
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      await page.unroute('**/api/executive/dashboard?*')
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('.manager-metric dd')?.textContent === '10')
      assert.equal(await metric('Submission rate').innerText(), '86%')
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      const spacing = await page.evaluate(() => {
        const bottom = Math.max(...[...document.querySelectorAll('.manager-metric')].map((card) => card.getBoundingClientRect().bottom))
        const comparison = [...document.querySelectorAll('section')].find((card) => card.querySelector('h2')?.textContent === 'Business comparison')!
        return comparison.getBoundingClientRect().top - bottom
      })
      assert.ok(spacing >= 20, `Metric cards need space before the comparison chart; observed ${spacing}px`)
      await page.screenshot({ path: `${output}/mobile.png`, fullPage: true })
      const mobileScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(mobileScan.violations.map(({ id }) => id), [])
      await writeFile(`${output}/browser.json`, JSON.stringify({ mode, signInAttempts, normal: normal.metrics, errors, diagnostics }, null, 2))
      assert.deepEqual(errors, [])
      await context.close()
    } finally { releases.forEach((release) => release()); await browser?.close(); app.kill(); await exited; await db.$disconnect() }
  })
}
