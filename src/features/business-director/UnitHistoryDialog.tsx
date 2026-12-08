import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CalendarDays } from 'lucide-react'
import { Badge } from '../../components/ui/Badge.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Dialog } from '../../components/ui/Dialog.tsx'
import { SkeletonTable } from '../../components/ui/Skeleton.tsx'
import { Table } from '../../components/ui/Table.tsx'
import { DateRange } from '../employee/DateRange.tsx'
import { displayDate, isoWeek } from '../employee/date.ts'
import { taskStatuses } from '../employee/contracts.ts'
import { Pagination } from '../employee/Pagination.tsx'
import { useEmployeeRead } from '../employee/useEmployeeRead.ts'
import { selectionParameters } from './units-state.ts'
import { unitHistoryStatuses } from './units-contracts.ts'
import type { UnitHistory, UnitHistoryStatus, UnitHistoryView } from './units-contracts.ts'
import { UnitAvailability, UnitFeedback } from './UnitFeedback.tsx'
import { useUnitForeground } from './unit-hooks.ts'
import { UnitTaskDialog, unitMissingMessage } from './UnitTaskDialog.tsx'

export function UnitHistoryDialog({ unitId, history, onHistory, onClose, onDenied, onSessionInvalid, openerRef, headingRef }: {
  unitId: string; history: UnitHistoryView; onHistory: (value: UnitHistoryView) => void
  onClose: () => void; onDenied: () => void; onSessionInvalid: () => void
  openerRef: RefObject<HTMLElement | null>; headingRef: RefObject<HTMLHeadingElement | null>
}) {
  const params = selectionParameters(history.selection)
  params.set('anchorWeek', history.anchorWeek)
  params.set('status', history.status)
  params.set('page', String(history.page))
  const url = `/api/business-director/units/${encodeURIComponent(unitId)}/people/${encodeURIComponent(history.personId)}/history?${params}`
  const read = useEmployeeRead<UnitHistory>(url, onSessionInvalid, unitMissingMessage)
  useUnitForeground(read.retry)
  const [rangeOpen, setRangeOpen] = useState(false)
  const focus = useRef<HTMLDivElement>(null)
  const lastAction = useRef<HTMLElement>(null)
  // The announcement scope remounts modal content on reopen. Retain the
  // action's identity and bind the new node, rather than a detached opener.
  const returnAction = useRef<string | null>(null)
  const data = read.data
  useEffect(() => { if (read.error === unitMissingMessage) onDenied() }, [read.error, onDenied])
  const title = `All tasks · ${data?.personName ?? history.name}`
  return <>
    <Dialog open={!rangeOpen && !history.detail} title={title} size="wide" onClose={onClose}
      initialFocusRef={lastAction} returnFocusRef={openerRef} fallbackFocusRef={headingRef} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={focus} tabIndex={-1} role="region" aria-label="Unit employee task history">
        <div className="unit-filterbar"><Button ref={(button) => { if (returnAction.current === 'range') lastAction.current = button }} onClick={(event) => { returnAction.current = 'range'; lastAction.current = event.currentTarget; setRangeOpen(true) }} disabled={!data}>
          <CalendarDays aria-hidden="true" />Date range</Button>
          <select aria-label="Task status" value={history.status} onChange={(event) => onHistory({ ...history, status: event.target.value as UnitHistoryStatus, page: 1, detail: null })}>
            {Object.entries(unitHistoryStatuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
          {JSON.stringify(history.selection) !== JSON.stringify(history.origin) && <Button size="small" onClick={() => onHistory({ ...history, selection: history.origin, page: 1, detail: null })}>Clear range</Button>}
        </div>
        <p className="employee-read-message">{history.selection.kind === 'week' ? `Week of ${displayDate(history.selection.week)}` : `${displayDate(history.selection.from)} to ${displayDate(history.selection.to)}`}</p>
        <UnitFeedback read={read} id={url} focusRef={focus} />
        {data && <UnitAvailability data={data} />}
        {read.loading && !data ? <SkeletonTable rows={4} cols={4} /> : data && <>
          {data.tasks.items.length ? <Table caption={`Tasks for ${data.personName} in this unit`} headings={['Week', 'Task', 'Status', 'Dates']}>
            {data.tasks.items.map((task) => <tr key={task.id}><td>Week {isoWeek(task.week)}<small className="unit-secondary">{displayDate(task.week)}</small></td>
              <th scope="row"><button ref={(button) => { if (returnAction.current === task.id) lastAction.current = button }} type="button" className="unit-task-link" onClick={(event) => {
                returnAction.current = task.id
                lastAction.current = event.currentTarget
                onHistory({ ...history, detail: { id: task.id, week: task.week, commentPage: 1 } })
              }}>{task.title}</button><small className="unit-secondary">{task.employeeName}</small></th>
              <td><Badge status={task.status === 'APPROVED' ? 'Completed' : taskStatuses[task.status]} /></td>
              <td>{displayDate(task.startsOn, false)} to {displayDate(task.endsOn)}</td></tr>)}
          </Table> : <p className="manager-empty">{data.tasks.total ? 'No verified tasks on this page.' : data.complete ? 'No tasks match this period and status.' : 'No verified tasks to show. Results are incomplete.'}</p>}
          {!data.complete && <p className="employee-read-message">{data.tasks.total} verified task records.</p>}
          <Pagination value={data.tasks} label="task history" onPage={(page) => { focus.current?.focus(); onHistory({ ...history, page }) }} />
        </>}
      </div>
    </Dialog>
    {rangeOpen && data && <DateRange selection={history.selection} anchor={history.anchorWeek} currentWeek={data.currentWeekStart} asOf={data.asOf}
      onClose={() => setRangeOpen(false)} onApply={(selection) => {
        onHistory({ ...history, selection: selection ?? history.origin, page: 1, detail: null })
        setRangeOpen(false)
      }} />}
    {history.detail && <UnitTaskDialog key={`${history.detail.id}:${history.detail.week}`} unitId={unitId} history={history} onHistory={onHistory}
      onClose={() => onHistory({ ...history, detail: null })} onDenied={onDenied} onSessionInvalid={onSessionInvalid} fallbackRef={focus} />}
  </>
}
