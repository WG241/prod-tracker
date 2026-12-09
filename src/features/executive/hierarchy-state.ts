import type { Selection } from '../employee/contracts.ts'
import { rangeError, shiftDate } from '../employee/date.ts'
import { selectionParameters } from '../business-director/units-state.ts'
export type HierarchyLocation = { selection: Selection | null; businessId: string | null; unitId: string | null; page: number; error?: string }
export function hierarchyLocation(selection: Selection | null, businessId?: string | null, unitId?: string | null, page = 1) {
  const params = selectionParameters(selection)
  if (businessId) params.set('businessId', businessId)
  if (unitId) params.set('unitId', unitId)
  if (page > 1) params.set('page', String(page))
  return `/executive/businesses${params.size ? `?${params}` : ''}`
}
export function parseHierarchyLocation(location: string): HierarchyLocation {
  const result: HierarchyLocation = { selection: null, businessId: null, unitId: null, page: 1 }
  const params = new URL(location, 'http://localhost').searchParams
  const invalid = () => ({ ...result, error: 'This Businesses link is not valid. Check its scope and dates.' })
  for (const key of params.keys()) if (!['week', 'from', 'to', 'businessId', 'unitId', 'page'].includes(key) || params.getAll(key).length !== 1) return invalid()
  const week = params.get('week'), from = params.get('from'), to = params.get('to')
  if (from !== null || to !== null) {
    if (!from || !to || week !== null || Object.keys(rangeError(from, to)).length) return invalid()
    result.selection = { kind: 'range', from, to }
  } else if (week !== null) {
    if (Object.keys(rangeError(week, week)).length || new Date(week).getUTCDay() !== 1) return invalid()
    result.selection = { kind: 'week', week }
  }
  result.businessId = params.get('businessId'); result.unitId = params.get('unitId')
  if ([result.businessId, result.unitId].some((id) => id !== null && !/^[A-Za-z0-9_-]{1,160}$/.test(id)) || result.unitId && !result.businessId) return invalid()
  const page = params.get('page') ?? '1'
  if (!/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)) || result.unitId && params.has('page')) return invalid()
  return { ...result, page: Number(page) }
}
export const hierarchyPresets = ['This week', 'Last 4 weeks', 'This month', 'Last 3 months'] as const
export function hierarchyPreset(label: typeof hierarchyPresets[number], currentWeek: string, asOf: string): Selection {
  if (label === 'This week') return { kind: 'week', week: currentWeek }
  if (label === 'Last 4 weeks') return { kind: 'range', from: shiftDate(currentWeek, -21) ?? '0001-01-01', to: shiftDate(currentWeek, 4)! }
  const date = new Date(Date.parse(asOf) + 3600000), first = new Date(date)
  first.setUTCDate(1); first.setUTCHours(0, 0, 0, 0)
  if (label === 'Last 3 months') first.setUTCMonth(first.getUTCMonth() - 2)
  date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + 1, 0)
  return { kind: 'range', from: first.toISOString().slice(0, 10), to: date.toISOString().slice(0, 10) }
}
