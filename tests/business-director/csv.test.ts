import assert from 'node:assert/strict'
import { test } from 'node:test'
import { csvCell, csvLimits, CsvLimitFailure, writeCsv } from '../../server/exports/csv.ts'
import { recordsQuery } from '../../server/business-director/records-query.ts'
import { recordsFilename } from '../../src/features/business-director/records-contracts.ts'

test('AC4,5 CSV neutralizes spreadsheet initiators even behind whitespace or hidden controls', () => {
  for (const value of ['=1+1', '+SUM(A1)', '-2+2', '@command', '＝1', '＋2', '－3', '＠4', '\tplain', '\rplain', '\nplain', ' \tplain', '\0\u200b =SUM(A1)', '\ufeff＋2']) {
    assert.ok(csvCell(value).startsWith('"Text: '), JSON.stringify(value))
  }
  for (const value of ['Ordinary name', 'Ada + Bola', '100%', 'Excluded', ' Recruitment']) assert.equal(csvCell(value), `"${value}"`)
  assert.equal(csvCell('Name, "quoted"\ncontinued'), '"Name, ""quoted""\ncontinued"')
})
test('AC4 CSV includes a UTF8 marker, quoted header, CRLF and enforces both complete output bounds', () => {
  assert.equal(writeCsv(['Employee'], []), '\uFEFF"Employee"\r\n')
  assert.equal(writeCsv(['Employee'], [['Name, "quoted"\ncontinued']]), '\uFEFF"Employee"\r\n"Name, ""quoted""\ncontinued"\r\n')
  assert.doesNotThrow(() => writeCsv(['N'], Array.from({ length: csvLimits.rows }, () => ['small'])))
  assert.throws(() => writeCsv(['N'], Array.from({ length: csvLimits.rows + 1 }, () => ['small'])), CsvLimitFailure)
  assert.throws(() => writeCsv(['N'], [['é'.repeat(csvLimits.bytes / 2)]]), CsvLimitFailure)
})
test('AC1,4 selectors normalize filters and exports require explicit effective dates with no page selector', () => {
  const at = new Date('2026-12-04T12:00:00Z'), latest = '2026-11-23'
  const initial = recordsQuery('/records?search=%20ADA%20', at, latest)
  assert.deepEqual(initial.selection, { kind: 'week', week: latest })
  assert.equal(initial.search, 'ada')
  for (const query of ['page=0', 'status=COMPLETED', 'week=2026-12-01', 'search=' + 'a'.repeat(121), 'businessId=foreign', 'week=2026-11-23&week=2026-11-23', 'from=2026-01-01&to=2027-01-02']) assert.throws(() => recordsQuery('/records?' + query, at, latest))
  assert.throws(() => recordsQuery('/records?status=ON_LEAVE', at, latest), { status: 422, code: 'FILTER_UNAVAILABLE' })
  assert.throws(() => recordsQuery('/records', at, latest, true))
  assert.throws(() => recordsQuery('/records?week=2026-11-23&page=1', at, latest, true))
  assert.equal(recordsFilename(initial.selection), 'performance-records-2026-11-23.csv')
  assert.equal(recordsFilename({ kind: 'range', from: '2026-01-01', to: '2026-12-31' }), 'performance-records-2026-01-01-to-2026-12-31.csv')
})
