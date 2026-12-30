const PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{20,}/g,
  /(?:sk|rk)_live_[A-Za-z0-9]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{36,}/g,
  /github_pat_\w{40,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[\w-]{35}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
  /(?<=:\/\/[^/\s:@]+:)[^/\s@]+(?=@)/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
]

export const redact = (value: string): string =>
  PATTERNS.reduce((text, pattern) => text.replace(pattern, '[REDACTED]'), value)
