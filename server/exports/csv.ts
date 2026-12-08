export const csvLimits = { rows: 10_000, bytes: 10 * 1024 * 1024 } as const
export class CsvLimitFailure extends Error {}

// Formula protection applies before CSV quoting, including hidden leading
// controls. CSV escaping alone does not stop spreadsheet formula execution.
export function csvCell(value: string | number) {
  const text = String(value)
  const safe = /^[\s\p{Cc}\p{Cf}]*[\t\r\n=+\-@＝＋－＠]/u.test(text) ? `Text: ${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
export function writeCsv(headers: readonly string[], rows: Iterable<readonly (string | number)[]>) {
  const lines = ['\uFEFF' + headers.map(csvCell).join(',') + '\r\n']
  let bytes = Buffer.byteLength(lines[0]), count = 0
  if (bytes > csvLimits.bytes) throw new CsvLimitFailure()
  for (const row of rows) {
    if (++count > csvLimits.rows) throw new CsvLimitFailure()
    const line = row.map(csvCell).join(',') + '\r\n'
    bytes += Buffer.byteLength(line)
    if (bytes > csvLimits.bytes) throw new CsvLimitFailure()
    lines.push(line)
  }
  return lines.join('')
}
