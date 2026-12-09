const messages = {
  REPORT_INCOMPLETE: 'This report is incomplete. Refresh the report before trying again.',
  VIEW_CHANGED: 'The report has changed. Refresh the report before trying again.',
  EXPORT_TOO_LARGE: 'This report is too large for this output.',
  PRECONDITION_REQUIRED: 'Refresh the report before trying again.',
} as const
export class ReportFailure extends Error {
  code: keyof typeof messages
  status: number
  constructor(code: keyof typeof messages, status: number) { super(messages[code]); this.code = code; this.status = status }
}
