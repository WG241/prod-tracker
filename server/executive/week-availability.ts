import type { RecordsAvailability } from '../../src/features/executive/records-contracts.ts'
import type { GroupWeek } from './cohorts.ts'
import { groupKey } from './cohorts.ts'

export function executiveWeekAvailability(week: GroupWeek, current: Date, at: Date): RecordsAvailability {
  const complete = week.state === 'AVAILABLE' && !!week.proof && !week.invalidMembership.has(groupKey)
    && !week.invalidPerformance.has(groupKey) && !week.incompleteDirectory?.has(groupKey)
  return week.start > current ? 'NOT_OPEN' : week.freezesAt > at ? 'CURRENT'
    : week.state === 'OUTSIDE_COVERAGE' ? 'OUTSIDE_COVERAGE' : complete ? 'FROZEN' : 'UNAVAILABLE'
}
