export interface SearchCandidate {
  path: string
  size(): Promise<number>
  read(): Promise<Uint8Array>
  stagedContent?: string
}

export interface SearchOptions {
  checkPath(filePath: string): Promise<boolean>
  matchesLine(line: string): boolean
  onFileError?(filePath: string, error: unknown): void
  isCancelled?(): boolean
  maxResults?: number
  maxMatchesPerFile?: number
  maxFileBytes?: number
}

const DEFAULT_MAX_RESULTS = 100
const DEFAULT_MAX_MATCHES_PER_FILE = 3
const DEFAULT_MAX_FILE_BYTES = 1_000_000

export async function searchFiles(
  candidates: Iterable<SearchCandidate>,
  options: SearchOptions,
): Promise<string> {
  const maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS
  const maxMatchesPerFile = options.maxMatchesPerFile ?? DEFAULT_MAX_MATCHES_PER_FILE
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const matches: string[] = []
  let truncated = false

  for (const candidate of candidates) {
    if (options.isCancelled?.()) throw new Error('Request stopped.')
    if (matches.length >= maxResults) {
      truncated = true
      break
    }

    try {
      if (!(await options.checkPath(candidate.path))) continue

      let text: string | undefined
      if (candidate.stagedContent !== undefined) {
        if (Buffer.byteLength(candidate.stagedContent, 'utf8') > maxFileBytes || candidate.stagedContent.includes('\0')) continue
        text = candidate.stagedContent
      } else {
        const size = await candidate.size()
        if (size > maxFileBytes) continue
        const bytes = await candidate.read()
        if (bytes.byteLength > maxFileBytes || bytes.includes(0)) continue
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch (error) {
          if (error instanceof TypeError) continue
          throw error
        }
      }

      let matchedLines = 0
      const lines = text.split(/\r?\n/)
      for (let index = 0; index < lines.length && matchedLines < maxMatchesPerFile; index++) {
        const line = lines[index]
        if (!options.matchesLine(line)) continue
        matches.push(`${candidate.path}:${index + 1}: ${line.slice(0, 600)}`)
        matchedLines++
        if (matches.length >= maxResults) {
          truncated = true
          break
        }
      }
    } catch (error) {
      if (options.isCancelled?.()) throw error
      options.onFileError?.(candidate.path, error)
    }
  }

  if (!matches.length) return 'No matches. Try searching with different words.'
  if (truncated) matches.push(`[Search results cut off at ${maxResults} matches.]`)
  return matches.join('\n')
}
