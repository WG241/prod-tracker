import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import { requestEmailPass, startEmailWorker } from '../../server/email/worker.ts'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function withPreviewDirectory(run: (directory: string) => Promise<void>) {
  const previousDirectory = process.cwd()
  const previousMode = process.env.EMAIL_MODE
  const root = await mkdtemp(join(tmpdir(), 'workforce-email-worker-'))
  try {
    const directory = join(root, '.local', 'email-preview')
    await mkdir(directory, { recursive: true })
    process.chdir(root)
    process.env.EMAIL_MODE = 'off'
    await run(directory)
  } finally {
    process.chdir(previousDirectory)
    if (previousMode === undefined) delete process.env.EMAIL_MODE
    else process.env.EMAIL_MODE = previousMode
    await rm(root, { recursive: true, force: true })
  }
}

test('email off schedules preview expiry without polling PostgreSQL', { timeout: 5000 }, async (t) => {
  const now = new Date('2026-12-09T09:00:00Z')
  const lifetime = 7 * 86_400_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now })
  const setTimer = globalThis.setTimeout
  const scheduled = deferred<number>()
  t.mock.method(globalThis, 'setTimeout', (callback: () => void, delay: number) => {
    scheduled.resolve(delay)
    return setTimer(callback, delay)
  })
  await withPreviewDirectory(async (directory) => {
    const artifact = join(directory, `${randomUUID()}.json`)
    await writeFile(artifact, '{}')
    await utimes(artifact, now, now)
    const pruned = deferred()
    let transactions = 0
    const db = {
      async $transaction(run: (tx: { $queryRaw: () => Promise<unknown> }) => Promise<unknown>) {
        transactions++
        const result = await run({ $queryRaw: async () => [] })
        pruned.resolve()
        return result
      },
    } as unknown as PrismaClient
    const stop = startEmailWorker(db)
    try {
      assert.equal(await scheduled.promise, lifetime)
      t.mock.timers.tick(30_000)
      assert.equal(transactions, 0)
      assert.equal(await readFile(artifact, 'utf8'), '{}')
      t.mock.timers.tick(lifetime - 30_000)
      await pruned.promise
      await assert.rejects(readFile(artifact), { code: 'ENOENT' })
      assert.equal(transactions, 1)
    } finally { await stop() }
  })
})

test('enabled email still checks the outbox on startup, on demand and every 30 seconds', { timeout: 5000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  await withPreviewDirectory(async () => {
    process.env.EMAIL_MODE = 'invalid-for-test'
    t.mock.method(console, 'error', () => {})
    let queries = 0
    let checked = deferred()
    const db = {
      async $transaction(run: (tx: { $queryRaw: () => Promise<unknown> }) => Promise<unknown>) {
        return run({ async $queryRaw() { queries++; checked.resolve(); return [] } })
      },
    } as unknown as PrismaClient
    const stop = startEmailWorker(db)
    try {
      await checked.promise
      checked = deferred()
      requestEmailPass()
      await checked.promise
      checked = deferred()
      t.mock.timers.tick(30_000)
      await checked.promise
      assert.equal(queries, 3)
    } finally { await stop() }
  })
})
