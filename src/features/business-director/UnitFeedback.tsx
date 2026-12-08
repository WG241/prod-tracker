import type { RefObject } from 'react'
import { AnnounceEvent } from '../../components/accessibility/Announcements.tsx'
import { Button } from '../../components/ui/Button.tsx'
import type { ReadClock } from '../employee/contracts.ts'
import { displayDate, displayTime } from '../employee/date.ts'
import type { UnitPeriod } from './units-contracts.ts'

export function UnitFeedback({ read, id, focusRef, label = 'unit records' }: {
  read: { data: ReadClock | null; error: string; loading: boolean; stale: boolean; retry: () => void }
  id: string; focusRef: RefObject<HTMLElement | null>; label?: string
}) {
  const stale = !!read.data && (read.stale || read.loading)
  return <>
    {read.loading && !read.data && <AnnounceEvent event={{ id: `unit-loading:${id}`, message: `Loading ${label}…`, intent: 'status' }} />}
    {(read.error || stale) && <div className="employee-banner employee-amber"><p>{read.error || 'These records may be out of date.'}
      {read.data ? ` Last loaded ${displayTime(read.data.asOf)}.` : ''}</p>
      <Button size="small" onClick={() => { focusRef.current?.focus(); read.retry() }}>{read.data ? 'Reload latest' : 'Retry'}</Button>
      <AnnounceEvent event={{ id: `unit-error:${id}:${read.error}:${read.data?.asOf}`, message: read.error || 'These records may be out of date.', intent: read.data ? 'status' : 'alert' }} /></div>}
  </>
}
export function UnitAvailability({ data }: { data: UnitPeriod }) {
  return <>
    {!data.complete && <p className="unit-incomplete" role="note">Results are incomplete. Counts below describe verified records only.</p>}
    {!!data.availability.length && data.availability.some((week) => !['CURRENT', 'FROZEN'].includes(week.state)) && <details className="unit-availability">
      <summary>Period availability</summary><ul>{data.availability.filter((week) => !['CURRENT', 'FROZEN'].includes(week.state)).map((week) => <li key={week.week}>
        {displayDate(week.week)}: {week.state === 'UNAVAILABLE' ? 'Required evidence is unavailable.' : week.state === 'NOT_OPEN' ? 'Not open.' : 'Outside historical coverage.'}
      </li>)}</ul>
    </details>}
    {!data.includedWeeks.length && <p className="employee-read-message">No workweeks fall within this period.</p>}
  </>
}
