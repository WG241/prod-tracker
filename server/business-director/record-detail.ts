import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { FrozenRecord, RecordTask } from '../../src/features/business-director/records-contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay } from '../data-model/calendar.ts'
import { EmployeeFailure, monday } from '../employee/calendar.ts'
import { managerWeek, page, selectors } from '../line-manager/query.ts'
import { clock, readBounds, slice } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { directorReporting } from './reporting.ts'
import { recordRows } from './records-projection.ts'

export async function readFrozenRecord(db: PrismaClient, actor: Actor, url: string, personId: string, weekId: string): Promise<FrozenRecord> {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt } = await directorPrincipal(tx, actor)
    const start = managerWeek(weekId), requestedPage = page(selectors(url, ['page']), 'page')
    const projection = await directorReporting(tx, [start], monday(at), business.id, at, personId, true)
    const week = projection.weeks.get(isoDay(start))!, row = recordRows([week]).find((value) => value.personId === personId)
    if (!row || week.evidence?.kind !== 'FROZEN') throw new EmployeeFailure('NOT_FOUND', 404)
    const tasks = slice(week.tasks.filter((task) => task.ownerId === personId).sort((a, b) => a.startsOn.getTime() - b.startsOn.getTime()
      || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)), requestedPage)
    const ids = tasks.items.map((task) => task.id)
    const saved = ids.length ? await tx.historyTaskSnapshot.findMany({ where: { id: { in: ids }, ownerId: personId, historyWeekId: week.evidence.archiveId! },
      include: { reviews: { where: { submittedAt: { lt: week.freezesAt } }, orderBy: { attemptNumber: 'desc' }, take: 1 } } }) : []
    const sources = ids.length ? await tx.weeklyTask.findMany({ where: { id: { in: ids }, ownerId: personId, tracker: { weekId: week.stored!.id, userId: personId } },
      include: { approvals: { orderBy: { attemptNumber: 'desc' }, take: 1, include: { decision: true } } } }) : []
    const savedById = new Map(saved.map((task) => [task.id, task])), sourceById = new Map(sources.map((task) => [task.id, task]))
    const items = tasks.items.map((task): RecordTask => {
      const captured = savedById.get(task.id)?.reviews[0], request = sourceById.get(task.id)?.approvals[0]
      let review: RecordTask['review'] = null, lateDecision: RecordTask['lateDecision'] = null
      if (captured) {
        const beforeClose = !!captured.decision && !!captured.decidedAt && captured.decidedAt < week.freezesAt
        review = { attempt: captured.attemptNumber, state: beforeClose ? 'DECIDED' : captured.state === 'WITHDRAWN' ? 'WITHDRAWN' : 'PENDING',
          submittedAt: captured.submittedAt.toISOString(), decision: beforeClose ? captured.decision : null,
          decidedAt: beforeClose ? captured.decidedAt!.toISOString() : null, reviewerName: beforeClose ? captured.reviewerName : null, reason: beforeClose ? captured.reason : null }
        const decision = request?.decision
        if (request?.id === captured.id && request.weeklyTaskId === task.id && request.submittedById === personId
          && request.attemptNumber === captured.attemptNumber && decision && decision.decidedAt >= week.freezesAt && decision.decidedAt <= at) {
          lateDecision = { decision: decision.decision, decidedAt: decision.decidedAt.toISOString() }
        }
      }
      return { id: task.id, title: task.title, activity: task.activity, startsOn: isoDay(task.startsOn), endsOn: isoDay(task.endsOn),
        status: task.status, reason: task.reason, review, lateDecision }
    })
    return { ...clock(at, expiresAt.toISOString(), [week.freezesAt]), row, availability: week.availability,
      complete: !week.evidence.incompleteOwners.has(personId), tasks: { ...tasks, items } }
  }, readBounds)
}
