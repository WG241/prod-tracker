import type { Selection } from '../employee/contracts.ts'
import { rangeError } from '../employee/date.ts'
import type { UnitsView } from './units-contracts.ts'

export function selectionParameters(selection: Selection | null) {
  return new URLSearchParams(selection?.kind === 'week' ? { week: selection.week }
    : selection?.kind === 'range' ? { from: selection.from, to: selection.to } : undefined)
}
export function unitsLocation(selection: Selection | null, unitId?: string | null) {
  const params = selectionParameters(selection)
  if (unitId) params.set('unitId', unitId)
  return `/business-director/units${params.size ? `?${params}` : ''}`
}
export function initialUnitsView(location: string): UnitsView {
  const view: UnitsView = { location, selection: null, anchor: null, unitId: null, page: 1, rosterPage: 1, mode: 'week', history: null }
  const params = new URL(location, 'http://localhost').searchParams
  const invalid = () => ({ ...view, error: 'This Units link is not valid. Check its unit and dates.' })
  for (const key of params.keys()) if (!['unitId', 'week', 'from', 'to'].includes(key) || params.getAll(key).length !== 1) return invalid()
  const unitId = params.get('unitId'), week = params.get('week'), from = params.get('from'), to = params.get('to')
  if (unitId !== null && !/^[A-Za-z0-9_-]{1,160}$/.test(unitId)) return invalid()
  if (from !== null || to !== null) {
    if (from === null || to === null || week !== null || Object.keys(rangeError(from, to)).length) return invalid()
    view.selection = { kind: 'range', from, to }; view.mode = 'range'
  } else if (week !== null) {
    if (Object.keys(rangeError(week, week)).length || new Date(week).getUTCDay() !== 1) return invalid()
    view.selection = { kind: 'week', week }; view.anchor = week
  }
  return { ...view, unitId }
}
export function monthSelection(anchor: string): Selection {
  const end = new Date(`${anchor}T00:00:00Z`)
  end.setUTCDate(1)
  const from = end.toISOString().slice(0, 10)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return { kind: 'range', from, to: end.toISOString().slice(0, 10) }
}
