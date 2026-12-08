import { page, period, selectors } from '../line-manager/query.ts'
import { EmployeeFailure } from '../employee/calendar.ts'
import { taskIdentity } from '../employee/task-validation.ts'
export function executiveRecordsQuery(url: string, at: Date, latest: string, exporting = false) {
  const params = selectors(url, ['week', 'from', 'to', 'businessId', ...(exporting ? [] : ['page'])])
  if (!params.has('week') && !params.has('from') && !params.has('to')) {
    if (exporting) throw new EmployeeFailure('INVALID_INPUT', 400)
    params.set('week', latest)
  }
  const businessId = params.has('businessId') ? taskIdentity(params.get('businessId')) : null
  return { ...period(params, at), businessId, page: page(params, 'page') }
}
