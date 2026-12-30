import { randomUUID } from 'node:crypto'
import type { Action, Decision } from './types'

export class Approvals {
  private pending = new Map<string, (ok: boolean) => void>()

  constructor(private readonly show: (id: string, action: Action, decision: Decision, evidence: string) => void) {}

  request(action: Action, decision: Decision, evidence: string, signal: AbortSignal, ms = 120_000): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    const id = randomUUID()
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout
      const finish = (ok: boolean) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', deny)
        this.pending.delete(id)
        resolve(ok)
      }
      const deny = () => finish(false)
      timer = setTimeout(deny, ms)
      signal.addEventListener('abort', deny)
      this.pending.set(id, finish)
      try {
        this.show(id, action, decision, evidence)
      } catch {
        deny()
      }
    })
  }

  answer(id: string, ok: boolean): void {
    this.pending.get(id)?.(ok === true)
  }

  denyAll(): void {
    for (const finish of [...this.pending.values()]) finish(false)
  }
}
