import type { Finding } from '../types'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

const BLOCKED_PATTERNS: [RegExp, string][] = [
  [/curl[^|;]*\|\s*(sh|bash|node|python|pwsh|powershell)/i, 'download piped to interpreter'],
  [/wget[^|;]*\|\s*(sh|bash|node|python|pwsh|powershell)/i, 'download piped to interpreter'],
  [/rm\s+(-[^\s]*r[^\s]*|\/s)[^\n]*(\/|[a-z]:\\)/i, 'recursive delete outside workspace'],
  [/^(?:[A-Za-z0-9+/]{20,}={0,2}|(?:base64|frombase64string|-enc|-encodedcommand)\b)/i, 'encoded command'],
  [/\$\([^)]*\)|`[^`]*`/, 'shell substitution'],
  [/\beval\b|\bInvoke-Expression\b/i, 'dynamic code execution'],
  [/\b(?:write|out-file|set-content|add-content)\b[^\n]*(\.env|\.npmrc|\.netrc|secret|\.pem|\.key)/i, 'writes to secrets file'],
]

export function checkScriptText(text: string): Finding[] {
  const findings: Finding[] = []
  if (/(?:curl|wget)[^|]*\|\s*(?:sh|bash|node|python|pwsh|powershell)\b/i.test(text)) {
    findings.push({ level: 'block', rule: 'script', reason: 'download piped to interpreter' })
  }
  for (const segment of text.split(/;|&&|\|\||\||>/)) {
    for (const [pattern, reason] of BLOCKED_PATTERNS) {
      if (pattern.test(segment)) findings.push({ level: 'block', rule: 'script', reason })
    }
  }
  return findings
}

export async function checkPackageScripts(exe: string, args: string[], root: string): Promise<{ findings: Finding[]; scripts: string; npmrc: string }> {
  if (!/^(npm|pnpm|yarn|bun)$/i.test(exe) || (args[0] !== 'run' && args[0] !== 'test')) {
    return { findings: [], scripts: '', npmrc: '' }
  }
  const name = args[0] === 'test' ? 'test' : args[1] ?? ''
  if (!name) return { findings: [], scripts: '', npmrc: '' }
  let scripts = ''
  const findings: Finding[] = []
  try {
    const packagePath = path.join(root, 'package.json')
    const packageText = await fs.readFile(packagePath, 'utf8')
    const packageJson = JSON.parse(packageText) as { scripts?: Record<string, unknown> }
    for (const key of [`pre${name}`, name, `post${name}`]) {
      const value = packageJson.scripts?.[key]
      if (typeof value === 'string') {
        scripts += `${key}: ${value}\n`
        findings.push(...checkScriptText(value))
      }
    }
  } catch {
    findings.push({ level: 'block', rule: 'scripts', reason: 'Unable to analyse package scripts' })
  }
  let npmrc = ''
  try {
    npmrc = await fs.readFile(path.join(root, '.npmrc'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      findings.push({ level: 'block', rule: 'scripts', reason: 'Unable to analyse project .npmrc' })
    }
  }
  return { findings, scripts: scripts.trim(), npmrc }
}
