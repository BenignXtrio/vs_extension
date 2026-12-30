import type { Action } from '../security/types'

export interface HookEvents {
  beforeTool: { action: Action }
  afterTool: { action: Action; result: string; durationMs: number }
  finish: { outcome: 'done' | 'error' | 'stopped'; steps: number }
}
export type HookName = keyof HookEvents
/** A beforeTool hook may return { block }. No hook can allow or change an action. */
export type Hook<K extends HookName> = (event: Readonly<HookEvents[K]>) =>
  | void
  | { block: string }
  | Promise<void | { block: string }>
