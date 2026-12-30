export const MIN_AGENT_STEPS = 5
export const MAX_AGENT_STEPS = 100
export const DEFAULT_AGENT_STEPS = 100

export function normalizeMaxAgentSteps(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_AGENT_STEPS
  return Math.min(MAX_AGENT_STEPS, Math.max(MIN_AGENT_STEPS, value))
}

export function stepsRemainingPrompt(stepsLeft: number): string {
  return stepsLeft <= 8
    ? `${stepsLeft} steps left. Fix missing imports, then return done.`
    : `${stepsLeft} steps left.`
}

export function stepLimitReason(maxSteps: number): string {
  return `Reached the ${maxSteps}-step limit before the agent returned done.`
}

export class ActionRepeatGuard {
  private previous = ''
  private count = 0

  observe(action: unknown): boolean {
    const signature = JSON.stringify(action)
    this.count = signature === this.previous ? this.count + 1 : 1
    this.previous = signature
    return this.count >= 3
  }
}
