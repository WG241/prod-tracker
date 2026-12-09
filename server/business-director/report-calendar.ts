import { day, isoDay, shiftDay, watCalendarDay, watMidnight } from '../data-model/calendar.ts'
import { EmployeeFailure } from '../employee/calendar.ts'

export function reportMonth(value: string) {
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value) || value === '9999-12') throw new EmployeeFailure('INVALID_INPUT', 400)
  return value
}
export function moveMonth(month: string, delta: number) {
  const date = day(`${month}-01`)
  date.setUTCMonth(date.getUTCMonth() + delta)
  return isoDay(date).slice(0, 7)
}
export function monthWeeks(month: string) {
  const first = day(`${reportMonth(month)}-01`), end = day(`${moveMonth(month, 1)}-01`)
  const weeks: Date[] = []
  for (let friday = shiftDay(first, (5 - first.getUTCDay() + 7) % 7); friday < end; friday = shiftDay(friday, 7)) weeks.push(shiftDay(friday, -4))
  return weeks
}
export function reportSchedule(month: string, monthEndDay: number) {
  return watMidnight(day(`${moveMonth(month, 1)}-${String(monthEndDay).padStart(2, '0')}`))
}
export const currentMonth = (at: Date) => isoDay(watCalendarDay(at)).slice(0, 7)
