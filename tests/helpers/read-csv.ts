// Parse complete CSV in tests, preserving embedded quotes, delimiters and
// line breaks instead of treating a spreadsheet row as a split line.
export function readCsv(text: string) {
  const rows: string[][] = [], row: string[] = []
  let value = '', quoted = false
  text = text.replace(/^\uFEFF/, '')
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index++ }
      else quoted = !quoted
    } else if (!quoted && char === ',') { row.push(value); value = '' }
    else if (!quoted && char === '\n') { row.push(value); rows.push([...row]); row.length = 0; value = '' }
    else if (!quoted && char === '\r') continue
    else value += char
  }
  if (value || row.length) { row.push(value); rows.push(row) }
  return rows
}
