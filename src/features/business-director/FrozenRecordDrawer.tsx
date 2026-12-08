import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { X } from 'lucide-react'
import { Badge } from '../../components/ui/Badge.tsx'
import { Button, IconButton } from '../../components/ui/Button.tsx'
import { Drawer } from '../../components/ui/Dialog.tsx'
import { SkeletonTaskList } from '../../components/ui/Skeleton.tsx'
import { taskStatuses } from '../employee/contracts.ts'
import { displayDate, displayTime, isoWeek, shiftDate } from '../employee/date.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import type { FrozenRecord, RecordsView } from './records-contracts.ts'
import { UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'

const missing = 'This frozen record is not available.'
export function FrozenRecordDrawer({ target, onPage, onClose, onDenied, onSessionInvalid, openerRef, headingRef }: {
  target: NonNullable<RecordsView['drawer']>; onPage: (page: number) => void; onClose: () => void; onDenied: () => void
  onSessionInvalid: () => void; openerRef: RefObject<HTMLElement | null>; headingRef: RefObject<HTMLElement | null>
}) {
  const url = `/api/business-director/performance-records/people/${encodeURIComponent(target.personId)}/weeks/${target.week}?page=${target.page}`
  const read = useEmployeeRead<FrozenRecord>(url, onSessionInvalid, missing)
  useUnitForeground(read.retry)
  const content = useRef<HTMLDivElement>(null)
  const [banner, setBanner] = useState(true)
  const data = read.data
  useEffect(() => { if (read.error === missing) onDenied() }, [read.error, onDenied])
  return <Drawer open title={`Frozen record · ${data?.row.name ?? target.name}`} onClose={onClose} initialFocusRef={content}
    returnFocusRef={openerRef} fallbackFocusRef={headingRef} footer={<><small>Read-only · Final statuses only</small><Button onClick={onClose}>Close</Button></>}>
    <div ref={content} tabIndex={-1} role="region" aria-label="Frozen employee record">
      {banner && <div className="employee-banner employee-gray records-final-message"><p>Week {isoWeek(target.week)} · {displayDate(target.week, false)} to {displayDate(shiftDate(target.week, 4) ?? target.week)} · Final record</p>
        <IconButton label="Dismiss record message" onClick={() => { content.current?.focus(); setBanner(false) }}><X aria-hidden="true" /></IconButton></div>}
      <UnitFeedback read={read} id={url} focusRef={content} label="frozen record" />
      {read.loading && !data ? <SkeletonTaskList count={3} /> : data && <>
        <dl className="employee-detail-meta"><div><dt>Employee</dt><dd>{data.row.name}</dd></div><div><dt>Manager at the time</dt><dd>{data.row.managerName}</dd></div></dl>
        {!data.complete && <p className="employee-banner employee-amber">Some task evidence is unavailable. Only independently verified tasks are shown.</p>}
        {data.tasks.items.length ? <div className="records-task-list">{data.tasks.items.map((task) => <article className="records-task" key={task.id}>
          <h3>{task.title}</h3><Badge status={task.status === 'APPROVED' ? 'Completed' : taskStatuses[task.status]} /><p>{task.activity}</p>
          <p className="employee-read-message">{displayDate(task.startsOn, false)} to {displayDate(task.endsOn)}</p>
          {task.reason && <p className="records-reason">{task.reason}</p>}
          {task.review?.decision && <p className="employee-read-message">{task.review.decision === 'APPROVE' ? 'Approved' : 'Declined'}{task.review.reviewerName ? ` by ${task.review.reviewerName}` : ''}{task.review.decidedAt ? ` on ${displayTime(task.review.decidedAt)}` : ''}.
            {task.review.reason ? ` ${task.review.reason}` : ''}</p>}
          {task.review?.state === 'PENDING' && <p className="employee-read-message">Awaiting approval at week close.</p>}
          {task.lateDecision && <p className="employee-banner employee-gray">Decision after week close: {task.lateDecision.decision === 'APPROVE' ? 'Approved' : 'Declined'} {displayTime(task.lateDecision.decidedAt)}. The week close status remains unchanged.</p>}
        </article>)}</div> : <p className="manager-empty">{data.tasks.total ? 'No verified tasks on this page.' : data.complete ? 'No tasks recorded.' : 'No verified tasks. Task evidence is unavailable.'}</p>}
        {!data.complete && <p className="employee-read-message">{data.tasks.total} verified task records.</p>}
        <Pagination value={data.tasks} label="frozen task" onPage={(page) => { content.current?.focus(); onPage(page) }} />
      </>}
    </div>
  </Drawer>
}
