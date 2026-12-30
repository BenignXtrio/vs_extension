import type { Hooks } from './registry'

/** Logs tool names and timing only: no paths, contents or output. */
export function registerLogging(hooks: Hooks, log: (line: string) => void): void {
  hooks.on('afterTool', ({ action, durationMs }) => log(`${action.tool} took ${durationMs}ms`))
  hooks.on('finish', ({ outcome, steps }) => log(`Finished: ${outcome} after ${steps} steps`))
}
