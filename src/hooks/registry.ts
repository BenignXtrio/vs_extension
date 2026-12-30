import type { Hook, HookEvents, HookName } from '../types/hooks'

/** Hooks are registered by extension code only, never loaded from a workspace. */
export class Hooks {
  private readonly list: { [K in HookName]: Hook<K>[] } = { beforeTool: [], afterTool: [], finish: [] }
  constructor(private readonly log: (line: string) => void = () => {}) {}

  on<K extends HookName>(name: K, hook: Hook<K>): () => void {
    const hooks = this.list[name] as Hook<K>[]
    hooks.push(hook)
    return () => { const i = hooks.indexOf(hook); if (i >= 0) hooks.splice(i, 1) }
  }

  /** Returns a reason when the action must not run. A failing beforeTool hook blocks. */
  async run<K extends HookName>(name: K, event: HookEvents[K]): Promise<string | undefined> {
    for (const hook of [...(this.list[name] as Hook<K>[])]) {
      try {
        const result = await hook(structuredClone(event))
        if (name === 'beforeTool' && result?.block) return result.block
      } catch (error) {
        this.log(`Hook ${name} failed: ${error instanceof Error ? error.message : String(error)}`)
        if (name === 'beforeTool') return 'A safety hook failed.'
      }
    }
    return undefined
  }
}
