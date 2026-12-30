import type { Decision, Finding, Level } from './types'

const rank: Record<Level, number> = { allow: 0, ask: 1, block: 2 }

export function decide(findings: Finding[]): Decision {
  if (!findings.length) {
    return {
      level: 'ask',
      findings: [{ level: 'ask', rule: 'unknown', reason: 'No rule covers this action' }],
    }
  }
  const level = findings.reduce<Level>(
    (current, finding) => (rank[finding.level] > rank[current] ? finding.level : current),
    'allow',
  )
  return { level, findings }
}

export function isSensitivePath(rel: string): boolean {
  const normalized = rel.replace(/\\/g, '/').toLowerCase()
  return (
    /(^|\/)\.searcheek(?:\/|$)/.test(normalized) ||
    normalized === 'package.json' ||
    normalized.endsWith('.lock') ||
    normalized.endsWith('.lockb') ||
    normalized === '.gitattributes' ||
    normalized.includes('/.vscode/') ||
    normalized.startsWith('.vscode/') ||
    normalized.includes('/.husky/') ||
    normalized.startsWith('.husky/') ||
    normalized.includes('/.github/') ||
    normalized.startsWith('.github/') ||
    /(^|\/)[^/]*config[^/]*\.[^/]+$/.test(normalized) ||
    /(^|\/)tsconfig[^/]*\.json$/.test(normalized) ||
    /(^|\/)(dockerfile[^/]*|docker-compose[^/]*\.[^/]+)$/.test(normalized) ||
    /(^|\/)(\.github|ci|deploy|deployment|migrations?|migrations)\//.test(normalized) ||
    /\.(sql|ya?ml)$/.test(normalized) && /(deploy|migration|ci)/.test(normalized)
  )
}
