import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { ExecutiveRecords } from '../../src/features/executive/records-contracts.ts'
import { executiveRecordsFilename } from '../../src/features/executive/records-contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { latestFrozenWeek } from '../business-director/records-query.ts'
import { RecordsFailure } from '../business-director/records-errors.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { isoDay } from '../data-model/calendar.ts'
import { CsvLimitFailure } from '../exports/csv.ts'
import { executivePrincipal } from './scope.ts'
import { executiveRecordsQuery } from './records-query.ts'
import { executiveRecordsCsv, executiveRecordsProjection, executiveRecordsViewTag } from './records-projection.ts'

export async function readExecutiveRecords(db: PrismaClient, actor: Actor, url: string): Promise<ExecutiveRecords> {
  return db.$transaction(async (tx) => {
    const { at, expiresAt, assignment } = await executivePrincipal(tx, actor), latest = await latestFrozenWeek(tx, at)
    const query = executiveRecordsQuery(url, at, latest.week), projection = await executiveRecordsProjection(tx, query, at)
    let csv: ExecutiveRecords['csv'] = { state: projection.state === 'COMPLETE' ? 'READY' : projection.state, viewTag: null }
    if (csv.state === 'READY') {
      try { executiveRecordsCsv(projection.rows); csv.viewTag = executiveRecordsViewTag(actor.context.user.id, query, projection) }
      catch (error) { if (!(error instanceof CsvLimitFailure)) throw error; csv = { state: 'TOO_LARGE', viewTag: null } }
    }
    return { ...clock(at, expiresAt.toISOString(), [...latest.transitions, ...projection.weeks.map((week) => week.freezesAt), ...(assignment.effectiveTo ? [assignment.effectiveTo] : [])]),
      latestFrozenWeek: latest.week, selection: query.selection, businessId: query.businessId, includedWeeks: query.included.map(isoDay),
      availability: projection.availability, state: projection.state, businesses: projection.businesses, records: slice(projection.rows, query.page), csv }
  }, readBounds)
}
export async function exportExecutiveRecords(db: PrismaClient, actor: Actor, url: string, ifMatch: string | undefined) {
  return db.$transaction(async (tx) => {
    const { at } = await executivePrincipal(tx, actor), latest = await latestFrozenWeek(tx, at), query = executiveRecordsQuery(url, at, latest.week, true)
    if (!ifMatch) throw new RecordsFailure('PRECONDITION_REQUIRED', 428)
    const projection = await executiveRecordsProjection(tx, query, at)
    if (projection.state !== 'COMPLETE') throw new RecordsFailure('EXPORT_UNAVAILABLE', 409)
    let content: string
    try { content = executiveRecordsCsv(projection.rows) }
    catch (error) { if (error instanceof CsvLimitFailure) throw new RecordsFailure('EXPORT_TOO_LARGE', 422); throw error }
    if (ifMatch !== executiveRecordsViewTag(actor.context.user.id, query, projection)) throw new RecordsFailure('VIEW_CHANGED', 412)
    return { filename: executiveRecordsFilename(query.selection), content }
  }, readBounds)
}
