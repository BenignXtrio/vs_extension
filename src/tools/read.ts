export interface ReadRange {
  startLine?: number
  endLine?: number
  maxChars: number
}

export function formatReadResult(filePath: string, content: string, range: ReadRange): string {
  const { startLine = 1, endLine, maxChars } = range
  if (!Number.isInteger(startLine) || startLine < 1) throw new Error('startLine must be a positive integer.')
  if (endLine !== undefined && (!Number.isInteger(endLine) || endLine < startLine)) {
    throw new Error('endLine must be a positive integer greater than or equal to startLine.')
  }

  const lines = content.split(/\r\n|\n|\r/)
  const total = lines.length
  if (startLine > total) {
    throw new Error(`startLine ${startLine} is past the end of ${filePath} (${total} lines).`)
  }

  const requestedEnd = Math.min(endLine ?? total, total)
  const selected: string[] = []
  const header = `${filePath}:\n`
  let resultLength = header.length
  let actualEnd = startLine - 1

  for (let lineNumber = startLine; lineNumber <= requestedEnd; lineNumber++) {
    const row = `${lineNumber}: ${lines[lineNumber - 1]}`
    const separatorLength = selected.length ? 1 : 0
    const note = `\nShowing lines ${startLine}-${lineNumber} of ${total}. To continue, read with startLine ${lineNumber + 1}.`
    if (resultLength + separatorLength + row.length + note.length > maxChars) {
      if (!selected.length) {
        throw new Error(`Line ${lineNumber} of ${filePath} is too long to fit in the tool result limit.`)
      }
      break
    }
    selected.push(row)
    resultLength += separatorLength + row.length
    actualEnd = lineNumber
  }

  const note = `Showing lines ${startLine}-${actualEnd} of ${total}. To continue, read with startLine ${actualEnd + 1}.`
  return `${header}${selected.join('\n')}\n${note}`
}
