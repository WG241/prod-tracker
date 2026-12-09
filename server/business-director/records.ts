import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { RecordList } from '../../src/features/business-director/records-contracts.ts'
import { recordsFilename } from '../../src/features/business-director/records-contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay } from '../data-model/calendar.ts'
import { csvLimits, CsvLimitFailure, writeCsv } from '../exports/csv.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { latestFrozenWeek, recordsQuery } from './records-query.ts'
import { recordsProjection, recordsViewTag } from './records-projection.ts'
import { RecordsFailure } from './records-errors.ts'

export async function readRecords(db: PrismaClient, actor: Actor, url: string): Promise<RecordList> {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt } = await directorPrincipal(tx, actor)
    const latest = await latestFrozenWeek(tx, at), query = recordsQuery(url, at, latest.week)
    const projection = await recordsProjection(tx, business.id, query, at)
    return { ...clock(at, expiresAt.toISOString(), [...latest.transitions, ...projection.weeks.map((week) => week.freezesAt)]),
      latestFrozenWeek: latest.week, selection: query.selection, filters: { search: query.search, status: query.status },
      includedWeeks: query.included.map(isoDay), availability: projection.weeks.map((week) => ({ week: isoDay(week.start), state: week.availability })),
      complete: projection.complete, records: slice(projection.rows, query.page),
      viewTag: projection.complete ? recordsViewTag(actor.context.user.id, business.id, query, projection.weeks) : null }
  }, readBounds)
}

export type RecordsCsv = { filename: string; content: string }
export async function exportRecords(db: PrismaClient, actor: Actor, url: string, ifMatch: string | undefined): Promise<RecordsCsv> {
  return db.$transaction(async (tx) => {
    const { at, business } = await directorPrincipal(tx, actor)
    const query = recordsQuery(url, at, (await latestFrozenWeek(tx, at)).week, true)
    if (!ifMatch) throw new RecordsFailure('PRECONDITION_REQUIRED', 428)
    const projection = await recordsProjection(tx, business.id, query, at)
    if (!projection.complete) throw new RecordsFailure('EXPORT_UNAVAILABLE', 409)
    if (ifMatch !== recordsViewTag(actor.context.user.id, business.id, query, projection.weeks)) throw new RecordsFailure('VIEW_CHANGED', 412)
    if (projection.rows.length > csvLimits.rows) throw new RecordsFailure('EXPORT_TOO_LARGE', 422)
    try {
      const content = writeCsv(['Week starting', 'Employee', 'Unit', 'Manager', 'Tasks', 'Approved', 'Blocked', 'Completion'],
        projection.rows.map((row) => [row.week, row.name, row.unitName, row.managerName, row.tasks!, row.approved!, row.blocked!, row.excluded ? 'Excluded' : `${row.completion}%`]))
      return { content, filename: recordsFilename(query.selection) }
    } catch (error) {
      if (error instanceof CsvLimitFailure) throw new RecordsFailure('EXPORT_TOO_LARGE', 422)
      throw error
    }
  }, readBounds)
}
