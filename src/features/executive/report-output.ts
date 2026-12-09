export const reportOutputMessages: Record<number, string> = {
  409: 'This report is incomplete. Refresh the report before trying again.',
  412: 'The report has changed. Refresh the report before trying again.',
  422: 'This report exceeds the output limit. CSV allows 10,000 rows including the group; print allows 1,000 businesses. Both allow up to 10 MiB.',
  428: 'Refresh the report before trying again.',
}
