import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Finding } from '../types'

const SECRET =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|\.dev\.vars|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.aws\/credentials|id_(rsa|dsa|ecdsa|ed25519)|secrets?\.(json|ya?ml|toml)|[^/]+\.(pem|key|pfx|p12))$/i

export async function checkPath(root: string, input: string): Promise<Finding[]> {
  const block = (rule: string, reason: string): Finding[] => [{ level: 'block', rule, reason }]
  if (input.includes('\0')) return block('path', 'Invalid path')
  const base = await fs.realpath(root)
  const resolved = path.resolve(base, input)
  const rel = path.relative(base, resolved).split(path.sep).join('/')
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
    return block('outside', 'Outside the workspace')
  }
  const parts = rel ? rel.split('/') : []
  if (parts.some((part) => /:|[. ]$|~\d/.test(part))) {
    return block('alias', 'Ambiguous file name')
  }
  if (parts.some((part) => part.toLowerCase() === '.git')) return block('git', 'Git internals')
  if (SECRET.test(rel)) return block('secret-file', 'Secrets file')

  let current = base
  for (const part of parts) {
    current = path.join(current, part)
    let stat
    try {
      stat = await fs.lstat(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break
      throw error
    }
    if (stat.isSymbolicLink()) return block('symlink', 'Path goes through a link')
    if (stat.isFile() && stat.nlink > 1) return block('hardlink', 'File has more than one hard link')
  }
  return []
}
