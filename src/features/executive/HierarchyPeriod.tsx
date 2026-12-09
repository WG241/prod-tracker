import { useRef, useState } from 'react'
import { Button } from '../../components/ui/Button.tsx'
import { InputField } from '../../components/ui/Field.tsx'
import { useFormValidation } from '../../components/accessibility/useFormValidation.ts'
import { displayDate, rangeError, shiftDate } from '../employee/date.ts'
import type { Selection } from '../employee/contracts.ts'
import type { HierarchyPeriod as Period } from './hierarchy-contracts.ts'
import { hierarchyPreset, hierarchyPresets } from './hierarchy-state.ts'

export function HierarchyPeriod({ data, onSelect }: { data: Period; onSelect: (selection: Selection) => void }) {
  const selection = data.selection, initialFrom = selection.kind === 'week' ? selection.week : selection.from, initialTo = selection.kind === 'week' ? shiftDate(selection.week, 4)! : selection.to
  return <PeriodForm key={`${initialFrom}:${initialTo}`} data={data} from={initialFrom} to={initialTo} onSelect={onSelect} />
}
function PeriodForm({ data, from: initialFrom, to: initialTo, onSelect }: { data: Period; from: string; to: string; onSelect: (selection: Selection) => void }) {
  const [from, setFrom] = useState(initialFrom), [to, setTo] = useState(initialTo)
  const fromRef = useRef<HTMLInputElement>(null), toRef = useRef<HTMLInputElement>(null)
  const validation = useFormValidation({ fields: [{ name: 'from', label: 'From', ref: fromRef }, { name: 'to', label: 'To', ref: toRef }], validate: () => rangeError(fromRef.current?.value ?? from, toRef.current?.value ?? to) })
  const revalidate = () => { validation.revalidate('from'); validation.revalidate('to') }
  return <section className="hierarchy-period" aria-label="Performance period"><p className="eyebrow">Performance period</p>
    <div className="hierarchy-presets">{hierarchyPresets.map((label) => <Button key={label} size="small" onClick={() => onSelect(hierarchyPreset(label, data.currentWeekStart, data.asOf))}>{label}</Button>)}<Button size="small" onClick={() => fromRef.current?.focus()}>Custom range</Button></div>
    <form className="hierarchy-date-form" noValidate onSubmit={(event) => {
      event.preventDefault()
      if (!validation.submit()) return
      onSelect({ kind: 'range', from, to })
    }}>
      <InputField ref={fromRef} label="From" type="date" value={from} error={validation.errors.from} onChange={(event) => { setFrom(event.target.value); revalidate() }} />
      <InputField ref={toRef} label="To" type="date" value={to} error={validation.errors.to} onChange={(event) => { setTo(event.target.value); revalidate() }} />
      <Button variant="primary" type="submit">Apply dates</Button><Button variant="ghost" onClick={() => onSelect({ kind: 'week', week: data.currentWeekStart })}>Reset to this week</Button>
    </form>
    <p>Showing {displayDate(initialFrom, false)} to {displayDate(initialTo)}. Rates exclude Employee weeks with no expected working days.</p>
  </section>
}
