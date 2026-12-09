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

for (const [mode, port] of [['development', 3021], ['production', 3022]] as const) {
  test(`AC1,7 Director Dashboard, charts, stale recovery and keyboard in ${mode}`, { timeout: 120000 }, async () => {
    const base = `http://127.0.0.1:${port}`
    const target = authTestDatabase(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL), db = createDatabase(target)
    const env = { ...process.env, DATABASE_URL: target, DATABASE_URL_UNPOOLED: target, HOST: '127.0.0.1', PORT: String(port),
      BETTER_AUTH_URL: base, TELEMETRY_MODE: 'off', EMAIL_MODE: 'off' }
    const fixture = await directorFixtures(db, readAuthConfig(env))
    const output = `.local/verification/feature21/${mode}`
    await mkdir(output, { recursive: true })
    const app = spawn(process.execPath, mode === 'development' ? ['--import', 'tsx', 'server/index.ts', '--dev'] : ['dist-server/server/index.js'],
      { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(app, 'exit')
    let diagnostics = ''
    app.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4000) })
    const ready = new Promise<void>((resolve, reject) => {
      app.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('Workforce app ready')) resolve() })
      app.once('error', reject)
      app.once('exit', (code) => reject(new Error(`App exited before readiness (${code}).`)))
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    const pageErrors: string[] = []
    try {
      await ready
      browser = await chromium.launch({ executablePath: process.env.MANAGER_BROWSER_EXECUTABLE })
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      assert.equal((await context.request.get(`${base}/api/health`)).status(), 200, diagnostics)
      const signIn = () => context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base },
        data: { email: fixture.people.get('director')!.email, password: fixture.password } })
      let signedIn = await signIn()
      for (let attempt = 0; signedIn.status() === 503 && attempt < 2; attempt++) { await setTimeout(1000); signedIn = await signIn() }
      assert.equal(signedIn.status(), 200, diagnostics)
      const page = await context.newPage()
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await page.goto(`${base}/business-director/dashboard`)
      await page.getByRole('heading', { name: fixture.business.name, exact: true }).waitFor()
      await page.getByText(fixture.people.get('manager')!.name, { exact: true }).waitFor()
      assert.equal(await page.getByText('75%', { exact: true }).first().isVisible(), true)
      assert.equal(await page.getByRole('heading', { name: 'Manager approval backlog' }).isVisible(), true)
      const unitLink = page.getByRole('link', { name: `View unit ${fixture.unit.name}`, exact: true })
      assert.equal(await unitLink.isVisible(), true)
      assert.ok((await unitLink.getAttribute('href'))?.includes(`unitId=${fixture.unit.id}`))
      const disclosures = page.getByText('View chart data', { exact: true })
      for (const item of await disclosures.all()) { await item.focus(); await page.keyboard.press('Enter') }
      assert.equal(await page.getByRole('table', { name: 'Unit comparison data' }).locator('tbody tr').count(), 2)
      assert.equal(await page.getByRole('table', { name: 'Weekly business trend data' }).locator('tbody tr').count(), 6)
      const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), [])
      await page.screenshot({ path: `${output}/dashboard.png`, fullPage: true })
      const dismiss = page.getByRole('button', { name: 'Dismiss overdue message' })
      await dismiss.focus()
      await page.keyboard.press('Enter')
      assert.equal(await dismiss.count(), 0)
      assert.equal(await page.getByRole('heading', { level: 1 }).evaluate((element) => element === document.activeElement), true)
      await page.getByRole('button', { name: 'Open date range' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('button', { name: 'Open date range' }).evaluate((element) => element === document.activeElement), true)
      await page.getByRole('button', { name: 'Next week', exact: true }).click()
      await page.getByText('Not open, future workweeks are excluded from these figures.', { exact: false }).waitFor()
      await page.getByRole('button', { name: 'This week', exact: true }).click()
      await page.getByText(fixture.people.get('manager')!.name, { exact: true }).waitFor()
      let offline = false, armClock = true
      await page.route('**/api/business-director/dashboard*', async (route) => {
        if (offline) { await route.abort('failed'); return }
        if (!armClock) { await route.continue(); return }
        const response = await route.fetch()
        const data = await response.json() as { asOf: string; nextChangeAt: string }
        data.nextChangeAt = new Date(Date.parse(data.asOf) + 1500).toISOString()
        await route.fulfill({ response, json: data })
      })
      await page.reload()
      await page.getByText(fixture.people.get('manager')!.name, { exact: true }).waitFor()
      armClock = false
      offline = true
      await page.getByRole('button', { name: 'Reload latest' }).waitFor()
      assert.equal(await page.getByRole('heading', { name: fixture.business.name, exact: true }).isVisible(), true)
      offline = false
      await page.getByRole('button', { name: 'Reload latest' }).click()
      await page.getByRole('button', { name: 'Reload latest' }).waitFor({ state: 'hidden' })
      await page.setViewportSize({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      const narrow = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
      assert.deepEqual(narrow.violations.map(({ id }) => id), [])
      await page.screenshot({ path: `${output}/dashboard-narrow.png`, fullPage: true })
      await context.request.post(`${base}/api/auth/sign-out`, { headers: { origin: base }, data: {} })
      const otherSignIn = await context.request.post(`${base}/api/auth/sign-in`, { headers: { origin: base },
        data: { email: fixture.people.get('otherDirector')!.email, password: fixture.password } })
      assert.equal(otherSignIn.status(), 200)
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      await page.getByRole('heading', { name: fixture.other.name, exact: true }).waitFor()
      assert.equal(await page.getByRole('heading', { name: fixture.business.name, exact: true }).count(), 0)
      assert.equal(await page.getByText(fixture.people.get('manager')!.name, { exact: true }).count(), 0)
      await context.request.post(`${base}/api/auth/sign-out`, { headers: { origin: base }, data: {} })
      await page.reload()
      await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
      assert.deepEqual(pageErrors, [])
      await writeFile(`${output}/browser.json`, JSON.stringify({ mode, pageErrors, diagnostics, checkedAt: new Date().toISOString() }, null, 2))
    } catch (failure) {
      await writeFile(`${output}/failure.txt`, `${failure instanceof Error ? failure.message.split('Call log:')[0] : 'Browser check failed'}\n${diagnostics}`)
      throw failure
    } finally {
      await browser?.close()
      if (app.exitCode === null && app.signalCode === null) { app.kill('SIGTERM'); await exited }
      await db.$disconnect()
    }
  })
}
