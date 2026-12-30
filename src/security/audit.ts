import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Level } from './types'

export interface AuditEntry {
  time: string
  tool: string
  target: string
  level: Level
  rules: string[]
  outcome: string
}

export class Audit {
  constructor(private readonly storageDir: string) {}

  async write(entry: Omit<AuditEntry, 'time'>): Promise<void> {
    await fs.mkdir(this.storageDir, { recursive: true })
    const safe = {
      time: new Date().toISOString(),
      tool: entry.tool,
      target: entry.target,
      level: entry.level,
      rules: entry.rules,
      outcome: entry.outcome,
    }
    await fs.appendFile(path.join(this.storageDir, 'searcheek-code-audit.jsonl'), `${JSON.stringify(safe)}\n`, 'utf8')
  }
}
