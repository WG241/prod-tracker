import type { PrismaClient } from '../../src/generated/prisma/client.ts'
import type { UnitTaskDetail } from '../../src/features/business-director/units-contracts.ts'
import type { Actor } from '../auth/owner-write.ts'
import { isoDay } from '../data-model/calendar.ts'
import { EmployeeFailure, monday } from '../employee/calendar.ts'
import { pageOffset } from '../employee/reads.ts'
import { managerWeek, page, selectors } from '../line-manager/query.ts'
import { clock, readBounds } from '../line-manager/reads.ts'
import { directorPrincipal } from './scope.ts'
import { directorReporting } from './reporting.ts'
import { missingUnitRecord } from './units.ts'

export function unitTaskQuery(url: string) {
  const query = selectors(url, ['week', 'commentPage'])
  if (!query.has('week')) throw new EmployeeFailure('INVALID_INPUT', 400)
  return { week: managerWeek(query.get('week')!), page: page(query, 'commentPage') }
}

export async function readUnitTask(db: PrismaClient, actor: Actor, url: string, unitId: string, personId: string, taskId: string): Promise<UnitTaskDetail> {
  return db.$transaction(async (tx) => {
    const { at, business, expiresAt } = await directorPrincipal(tx, actor)
    const query = unitTaskQuery(url)
    const { weeks } = await directorReporting(tx, [query.week], monday(at), business.id, at, personId)
    const week = weeks.get(isoDay(query.week))!
    const member = week.evidence ? week.members.get(personId) : null
    if (!member || member.unitId !== unitId) throw missingUnitRecord()
    const frozen = week.evidence!.kind === 'FROZEN'
    const task = week.tasks.find((row) => row.id === taskId && row.ownerId === personId)
    const source = week.stored ? await tx.weeklyTask.findFirst({ where: { id: taskId, ownerId: personId, tracker: { weekId: week.stored.id, userId: personId } },
      include: { approvals: { orderBy: { attemptNumber: 'desc' }, take: 1, include: { decision: { include: { actor: { select: { name: true } } } } } } } }) : null
    const saved = frozen ? await tx.historyTaskSnapshot.findFirst({ where: { id: taskId, ownerId: personId, historyWeekId: week.evidence!.archiveId! },
      include: { reviews: { where: { submittedAt: { lt: week.freezesAt } }, orderBy: { attemptNumber: 'desc' }, take: 1 } } }) : null
    if (!task) {
      if (frozen && (saved || (source && !source.deletedAt))) throw new EmployeeFailure('SERVICE_UNAVAILABLE', 503)
      throw missingUnitRecord()
    }
    let review: UnitTaskDetail['review'] = null
    let lateDecision: UnitTaskDetail['lateDecision'] = null
    const request = source?.approvals[0]
    if (frozen) {
      const captured = saved?.reviews[0]
      if (captured) {
        const beforeClose = !!captured.decision && !!captured.decidedAt && captured.decidedAt < week.freezesAt
        review = { attempt: captured.attemptNumber, state: beforeClose ? 'DECIDED' : captured.state === 'WITHDRAWN' ? 'WITHDRAWN' : 'PENDING',
          submittedAt: captured.submittedAt.toISOString(), decision: beforeClose ? captured.decision : null,
          decidedAt: beforeClose ? captured.decidedAt!.toISOString() : null, reviewerName: beforeClose ? captured.reviewerName : null,
          reason: beforeClose ? captured.reason : null }
        const decision = request?.decision
        if (request?.id === captured.id && request.weeklyTaskId === task.id && request.submittedById === personId
          && request.attemptNumber === captured.attemptNumber && decision && decision.decidedAt >= week.freezesAt && decision.decidedAt <= at) {
          lateDecision = { decision: decision.decision, decidedAt: decision.decidedAt.toISOString() }
        }
      }
    } else if (request?.submittedById === personId && request.weeklyTaskId === task.id && request.submittedAt <= at) {
      const decision = request.decision
      if ((!decision && request.state !== 'DECIDED') || (decision && request.state === 'DECIDED' && decision.decidedAt >= request.submittedAt && decision.decidedAt <= at)) {
        review = { attempt: request.attemptNumber, state: request.state, submittedAt: request.submittedAt.toISOString(),
          decision: decision?.decision ?? null, decidedAt: decision?.decidedAt.toISOString() ?? null,
          reviewerName: decision?.actor?.name?.trim() || null, reason: decision?.reason ?? null }
      }
    }
    const liveWhere = { weeklyTaskId: task.id, createdAt: { lte: at } }
    const savedWhere = { taskSnapshotId: task.id, createdAt: { lt: week.freezesAt } }
    const total = frozen ? await tx.historyCommentSnapshot.count({ where: savedWhere }) : await tx.taskComment.count({ where: liveWhere })
    const offset = pageOffset(query.page, total)
    const orderBy = [{ createdAt: 'asc' as const }, { id: 'asc' as const }]
    const comments = offset === null ? [] : frozen
      ? await tx.historyCommentSnapshot.findMany({ where: savedWhere, orderBy, skip: offset, take: 25,
        select: { id: true, body: true, authorName: true, createdAt: true } })
      : (await tx.taskComment.findMany({ where: liveWhere, orderBy, skip: offset, take: 25,
        select: { id: true, body: true, createdAt: true, author: { select: { name: true } } } }))
        .map((comment) => ({ id: comment.id, body: comment.body, authorName: comment.author.name?.trim() || 'Staff member', createdAt: comment.createdAt }))
    return { ...clock(at, expiresAt.toISOString(), [week.freezesAt]), week: isoDay(week.start), frozen,
      task: { id: task.id, title: task.title, activity: task.activity, startsOn: isoDay(task.startsOn), endsOn: isoDay(task.endsOn), status: task.status, reason: task.reason },
      owner: { name: member.name, unitName: member.unitName, businessName: member.businessName ?? business.name,
        managerName: member.managerName ?? 'Staff member', department: member.department ?? null },
      review, lateDecision, comments: { page: query.page, pageSize: 25, total,
        items: comments.map((comment) => ({ ...comment, body: comment.body.slice(0, 6000), authorName: comment.authorName.slice(0, 10000), createdAt: comment.createdAt.toISOString() })) } }
  }, readBounds)
}
