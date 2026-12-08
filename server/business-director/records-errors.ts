const messages = {
  FILTER_UNAVAILABLE: 'On leave filtering is unavailable because frozen records do not capture the leave classification.',
  EXPORT_UNAVAILABLE: 'This selection is incomplete or contains no workweeks. Refresh or choose a complete frozen period before exporting.',
  EXPORT_TOO_LARGE: 'This export exceeds 10,000 rows or 10 MiB. Choose a smaller period or narrower filters.',
  VIEW_CHANGED: 'These records have changed. Refresh the table before exporting again.',
  PRECONDITION_REQUIRED: 'Refresh the table before exporting these records.',
} as const
export class RecordsFailure extends Error {
  readonly code: keyof typeof messages
  readonly status: number
  constructor(code: keyof typeof messages, status: number) { super(messages[code]); this.code = code; this.status = status }
}
