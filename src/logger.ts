/** Central logger. No dependencies, so the web app and the extension use the same file. */
export type Level = 'debug' | 'info' | 'warn' | 'error'
export interface Entry { time: string; level: Level; module: string; message: string; data?: unknown[] }
export type Sink = (entry: Entry) => void

const RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }
const env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}
const isLevel = (v: unknown): v is Level => typeof v === 'string' && v in RANK

let minimum: Level = isLevel(env.LOG_LEVEL) ? env.LOG_LEVEL : env.NODE_ENV === 'production' ? 'info' : 'debug'

const SENSITIVE_KEY = /password|secret|authorization|cookie|api[-_]?key|^(access|refresh|id)?[-_]?token$|^(prompt|content|find|replace|code_verifier)$/i
const PATTERNS = [
  /sk[-_][A-Za-z0-9_-]{16,}/g, /gh[pousr]_[A-Za-z0-9]{30,}/g, /AIza[\w-]{35}/g,
  /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, /Bearer\s+[\w.~+/=-]{8,}/gi,
  /(?<=:\/\/[^/\s:@]{1,100}:)[^/\s@]+(?=@)/g,
]
const clean = (s: string) => PATTERNS.reduce((t, re) => t.replace(re, '[REDACTED]'), s).slice(0, 4_000)

function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return clean(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value) || depth > 4) return '[Truncated]'
  seen.add(value)
  let result: unknown
  if (value instanceof Error) {
    result = { name: value.name, message: clean(value.message), stack: value.stack && clean(value.stack) }
  } else if (Array.isArray(value)) {
    result = value.slice(0, 50).map((v) => sanitize(v, depth + 1, seen))
  } else {
    result = Object.fromEntries(Object.entries(value).slice(0, 50).map(([k, v]) =>
      [k, SENSITIVE_KEY.test(k) ? '[REDACTED]' : sanitize(v, depth + 1, seen)]))
  }
  seen.delete(value)
  return result
}

export const formatEntry = (e: Entry) =>
  `[${e.module}] ${e.message}${e.data?.length ? ` ${JSON.stringify(e.data.length === 1 ? e.data[0] : e.data)}` : ''}`

const consoleSink: Sink = (e) => {
  const line = env.NODE_ENV === 'production' ? JSON.stringify(e) : `${e.time} ${e.level.toUpperCase()} ${formatEntry(e)}`
  console[e.level](line)
}
let sink: Sink = consoleSink

export function configureLogger(options: { level?: Level; sink?: Sink }): void {
  if (options.level) minimum = options.level
  if (options.sink) sink = options.sink
}

export interface Logger extends Record<Level, (message: string, ...data: unknown[]) => void> {
  child(context: Record<string, unknown>): Logger
}

export function createLogger(module: string, context?: Record<string, unknown>): Logger {
  const write = (level: Level) => (message: string, ...data: unknown[]) => {
    if (RANK[level] < RANK[minimum]) return
    try {
      const all = context ? [context, ...data] : data
      sink({ time: new Date().toISOString(), level, module, message: clean(message), data: all.map((d) => sanitize(d)) })
    } catch {
      // logging must never break the caller
    }
  }
  return {
    debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error'),
    child: (extra) => createLogger(module, { ...context, ...extra }),
  }
}
