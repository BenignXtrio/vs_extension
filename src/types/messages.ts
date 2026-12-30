/** Everything the webview may send. Anything else is ignored. */
export type WebviewMessage =
  | { type: 'send'; prompt: string }
  | { type: 'approval'; id: string; approve: boolean }
  | { type: 'viewDiff'; path: string }
  | { type: 'undo' | 'keep' | 'reviewAll'; proposalId: number }
  | { type: 'continue' | 'stop' | 'apply' | 'reject' | 'marketplace' | 'removeAttachment' | 'selectModel' }
  | { type: 'attach'; name: string; text: string }

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

export function parseMessage(value: unknown): WebviewMessage | null {
  if (typeof value !== 'object' || value === null) return null
  const m = value as Record<string, unknown>
  switch (m.type) {
    case 'send':
      return text(m.prompt, 100_000) ? { type: 'send', prompt: m.prompt } : null
    case 'approval':
      return text(m.id, 100) && typeof m.approve === 'boolean'
        ? { type: 'approval', id: m.id, approve: m.approve }
        : null
    case 'viewDiff':
      return text(m.path, 1_000) ? { type: 'viewDiff', path: m.path } : null
    case 'undo':
    case 'keep':
    case 'reviewAll':
      return Number.isSafeInteger(m.proposalId)
        ? { type: m.type, proposalId: m.proposalId as number }
        : null
    case 'attach':
      return text(m.name, 100) && text(m.text, 100_000)
        ? { type: 'attach', name: m.name, text: m.text }
        : null
    case 'continue':
    case 'stop':
    case 'apply':
    case 'reject':
    case 'marketplace':
    case 'removeAttachment':
    case 'selectModel':
      return { type: m.type }
    default:
      return null
  }
}
