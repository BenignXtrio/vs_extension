import { redact } from '../security/detect/secrets'
import type { Flow, FlowKind, FlowStatus, FlowStep, FlowStepStatus } from '../shared'

export class FlowRecorder {
  readonly flow: Flow = { startedAt: Date.now(), status: 'running', steps: [] }
  private nextId = 1

  start(kind: FlowKind, label: string, detail?: string): number | undefined {
    if (this.flow.status !== 'running') return undefined
    const step: FlowStep = {
      id: this.nextId++,
      kind,
      label: redact(label).slice(0, 100),
      detail: detail ? redact(detail).slice(0, 200) : undefined,
      status: 'running',
      startedAt: Date.now(),
    }
    this.flow.steps.push(step)
    return step.id
  }

  update(id: number | undefined, status: FlowStepStatus): void {
    if (id === undefined || this.flow.status !== 'running') return
    const step = this.flow.steps.find((item) => item.id === id)
    if (!step || (step.status !== 'running' && step.status !== 'waiting')) return
    step.status = status
    if (status === 'done' || status === 'blocked' || status === 'failed') {
      step.durationMs = Math.max(0, Date.now() - step.startedAt)
    } else {
      step.durationMs = undefined
    }
  }

  close(status: Exclude<FlowStatus, 'running'>, kind: 'summary' | 'error' | 'stopped', text: string): void {
    if (this.flow.status !== 'running') return
    const finalStepStatus: FlowStepStatus = status === 'done' ? 'done' : 'failed'
    for (const step of this.flow.steps) {
      if (step.status === 'running' || step.status === 'waiting') {
        step.status = finalStepStatus
        step.durationMs = Math.max(0, Date.now() - step.startedAt)
      }
    }
    this.flow.status = status
    this.flow.closedAt = Date.now()
    this.flow.closing = { kind, text: redact(text).slice(0, 10_000) }
  }
}
