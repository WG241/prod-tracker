import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { Badge } from '../../components/ui/Badge.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Dialog } from '../../components/ui/Dialog.tsx'
import { SkeletonDetail } from '../../components/ui/Skeleton.tsx'
import { taskStatuses } from '../employee/contracts.ts'
import { displayDate, displayTime } from '../employee/date.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import type { UnitTaskDetail, UnitHistoryView } from './units-contracts.ts'
import { UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'

export const unitMissingMessage = 'This unit record is not available.'
export function UnitTaskDialog({ unitId, history, onHistory, onClose, onDenied, onSessionInvalid, fallbackRef }: {
  unitId: string; history: UnitHistoryView; onHistory: (value: UnitHistoryView) => void; onClose: () => void
  onDenied: () => void; onSessionInvalid: () => void; fallbackRef: RefObject<HTMLElement | null>
}) {
  const detail = history.detail!
  const url = `/api/business-director/units/${encodeURIComponent(unitId)}/people/${encodeURIComponent(history.personId)}/tasks/${encodeURIComponent(detail.id)}?week=${detail.week}&commentPage=${detail.commentPage}`
  const read = useEmployeeRead<UnitTaskDetail>(url, onSessionInvalid, unitMissingMessage)
  useUnitForeground(read.retry)
  const focus = useRef<HTMLDivElement>(null)
  useEffect(() => { if (read.error === unitMissingMessage) onDenied() }, [read.error, onDenied])
  const data = read.data
  return <Dialog open title={data?.frozen ? 'Frozen task record' : 'Task details'} onClose={onClose} initialFocusRef={focus} fallbackFocusRef={fallbackRef}
    footer={<><small>Read-only record</small><Button onClick={onClose}>Close</Button></>}>
    <div ref={focus} tabIndex={-1} role="region" aria-label="Unit task record">
      <UnitFeedback read={read} id={url} focusRef={focus} />
      {read.loading && !data && <SkeletonDetail />}
      {data && <>
        <Badge status={taskStatuses[data.task.status]} /><h3 className="employee-detail-title">{data.task.title}</h3>
        {data.task.reason && <div className="employee-banner employee-amber"><p>{data.task.reason}</p></div>}
        <dl className="employee-detail-meta"><div><dt>Owner</dt><dd>{data.owner.name}</dd></div>
          <div><dt>Dates</dt><dd>{displayDate(data.task.startsOn, false)} to {displayDate(data.task.endsOn)}</dd></div>
          <div><dt>Business</dt><dd>{data.owner.businessName}</dd></div><div><dt>Unit</dt><dd>{data.owner.unitName}</dd></div>
          <div><dt>Line manager</dt><dd>{data.owner.managerName}</dd></div></dl>
        <div className="employee-activity"><h4>Activity</h4><p>{data.task.activity}</p></div>
        {data.review && <p className="employee-read-message">Review attempt {data.review.attempt}, submitted {displayTime(data.review.submittedAt)}.
          {data.review.decision ? ` ${data.review.decision === 'APPROVE' ? 'Approved' : 'Declined'} ${data.review.decidedAt ? displayTime(data.review.decidedAt) : ''}.`
            : data.review.state === 'PENDING' ? data.frozen ? ' Awaiting approval at week close.' : ' Awaiting approval.' : ' Withdrawn.'}
          {data.review.reviewerName ? ` Reviewer: ${data.review.reviewerName}.` : ''}{data.review.reason ? ` ${data.review.reason}` : ''}</p>}
        {data.lateDecision && <div className="employee-banner employee-gray"><p>Decision after week close: {data.lateDecision.decision === 'APPROVE' ? 'Approved' : 'Declined'} {displayTime(data.lateDecision.decidedAt)}. The week close status remains unchanged.</p></div>}
        <h3 className="employee-comments-heading">Manager comments</h3>
        {data.comments.items.length ? <ul className="manager-notices">{data.comments.items.map((comment) => <li key={comment.id}><div>
          <strong>{comment.authorName}</strong><small>{displayTime(comment.createdAt)}</small><p className="manager-comment-body">{comment.body}</p>
        </div></li>)}</ul> : <p className="employee-read-message">No comments on this page.</p>}
        {(data.comments.total > 25 || detail.commentPage > 1) && <Pagination value={data.comments} label="comment" onPage={(commentPage) => onHistory({ ...history, detail: { ...detail, commentPage } })} />}
      </>}
    </div>
  </Dialog>
}
