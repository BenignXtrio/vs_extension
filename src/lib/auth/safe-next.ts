export function safeNext(value: unknown, fallback = '/radar'): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return fallback
  const base = 'https://internal.invalid'
  try {
    const url = new URL(value, base)
    return url.origin === base ? url.pathname + url.search : fallback
  } catch {
    return fallback
  }
}
