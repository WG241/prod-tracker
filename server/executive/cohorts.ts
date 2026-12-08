import type { FigureState } from '../../src/features/executive/contracts.ts'
import type { ReportingMember, ReportingTask } from '../business-director/reporting.ts'

export type CohortMember = ReportingMember & { businessId: string }
export type Cohort = { name: string | null; businessName: string | null; businessId?: string; unitId?: string; members: Map<string, CohortMember>; tasks: ReportingTask[]; directors?: Map<string, string> }
export type GroupWeek = {
  start: Date; freezesAt: Date; state: Exclude<FigureState, 'WITHHELD'>
  root: Cohort; businesses: Map<string, Cohort>; units: Map<string, Cohort>
  invalidMembership: Set<string>; invalidPerformance: Set<string>
  missingDirectors?: Set<string>; incompleteDirectory?: Set<string>
  proof?: { archiveId: string; publicationId: string; capturedAt: string }
}
export const groupKey = 'group'
export const businessKey = (id: string) => `business:${id}`
export const unitKey = (businessId: string, unitId: string) => `unit:${JSON.stringify([businessId, unitId])}`
export const emptyCohort = (name: string | null = null, businessName: string | null = null): Cohort => ({ name, businessName, members: new Map(), tasks: [] })
export function markInvalid(week: GroupWeek, businessId?: string | null, unitId?: string | null, membership = true) {
  const keys = [groupKey, ...(businessId ? [businessKey(businessId), ...(unitId ? [unitKey(businessId, unitId)] : [])] : [])]
  keys.forEach((key) => { week.invalidPerformance.add(key); if (membership) week.invalidMembership.add(key) })
}
function named(week: GroupWeek, map: Map<string, Cohort>, key: string, name: string, businessName: string, businessId: string, unitId?: string) {
  const existing = map.get(key)
  if (!existing) { map.set(key, emptyCohort(name, businessName)); return }
  if (existing.name !== name || existing.businessName !== businessName) { existing.name = null; existing.businessName = null; markInvalid(week, businessId, unitId) }
}
export function addScope(week: GroupWeek, businessId: string, businessName: string, unitId?: string | null, unitName?: string | null) {
  named(week, week.businesses, businessId, businessName, businessName, businessId)
  week.businesses.get(businessId)!.businessId = businessId
  if (unitId && unitName) {
    named(week, week.units, unitKey(businessId, unitId), unitName, businessName, businessId, unitId)
    const unit = week.units.get(unitKey(businessId, unitId))!
    unit.businessId = businessId; unit.unitId = unitId
  }
}
export function addMember(week: GroupWeek, member: CohortMember) {
  addScope(week, member.businessId, member.businessName!, member.unitId, member.unitName)
  week.root.members.set(member.id, member)
  week.businesses.get(member.businessId)!.members.set(member.id, member)
  week.units.get(unitKey(member.businessId, member.unitId))!.members.set(member.id, member)
}
export function addTask(week: GroupWeek, task: ReportingTask) {
  const member = week.root.members.get(task.ownerId)
  if (!member) return
  week.root.tasks.push(task)
  week.businesses.get(member.businessId)!.tasks.push(task)
  week.units.get(unitKey(member.businessId, member.unitId))!.tasks.push(task)
}
