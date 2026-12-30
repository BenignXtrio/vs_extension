import { checkCommand } from './detect/command'
import { checkPackageScripts } from './detect/scripts'
import { checkPath } from './detect/paths'
import { isSensitivePath, decide } from './policy'
import { redact } from './detect/secrets'
import type { Approvals } from './approval'
import type { Audit } from './audit'
import type { Action, Decision, Finding, Level } from './types'

export interface InspectResult {
  findings: Finding[]
  evidence: string
}

export interface GatewayContext {
  root: string
  trusted: boolean
  signal: AbortSignal
  approvals: Approvals
  audit: Audit
  staged: Map<string, { before: string | null; after: string; read: boolean }>
  unappliedEdits: boolean
  tools: {
    run(action: Action, ctx: GatewayContext): Promise<string>
  }
  inspect?: (action: Action, ctx: GatewayContext) => Promise<InspectResult>
  onError?: (action: Action, error: unknown) => void
  onBlocked?: (action: Action, reasons: string[]) => void
}

export function target(action: Action): string {
  if (action.tool === 'read' || action.tool === 'search' || action.tool === 'edit' ||
      action.tool === 'create' || action.tool === 'delete') {
    return 'path' in action ? action.path : ''
  }
  if (action.tool === 'run') return action.exe
  if (action.tool === 'install') return action.packages.join(', ')
  return ''
}

export async function inspect(action: Action, ctx: GatewayContext): Promise<InspectResult> {
  if (ctx.inspect) return ctx.inspect(action, ctx)
  const findings: Finding[] = []
  let evidence = ''

  if (action.tool === 'read' || action.tool === 'search') {
    if (action.tool === 'read') {
      findings.push(...await checkPath(ctx.root, action.path))
      if (!findings.length) findings.push({ level: 'allow', rule: 'read', reason: 'Normal workspace read' })
    } else {
      findings.push({ level: 'allow', rule: 'search', reason: 'Workspace search' })
    }
  } else if (action.tool === 'edit' || action.tool === 'create') {
    findings.push(...await checkPath(ctx.root, action.path))
    const rel = action.path.replace(/\\/g, '/')
    if (/(^|\/)extensions\/vscode\/src\/security\//.test(rel)) {
      findings.push({ level: 'block', rule: 'self-protection', reason: 'Writes to the security layer are blocked' })
    }
    if (!findings.length) {
      findings.push(isSensitivePath(rel)
        ? { level: 'ask', rule: 'sensitive-file', reason: 'Sensitive file requires approval' }
        : { level: 'allow', rule: 'proposal', reason: 'File change is staged and not applied directly' })
    }
    if (action.tool === 'edit') {
      const staged = ctx.staged.get(action.path)
      if (!staged?.read) findings.push({ level: 'block', rule: 'read-before-edit', reason: 'Existing file must be read before editing' })
    }
    if (action.tool === 'create' && ctx.staged.get(action.path)) {
      findings.push({ level: 'block', rule: 'create-existing', reason: 'File is already staged or exists' })
    }
    if (action.tool === 'create' && action.content.includes('[REDACTED]')) {
      findings.push({ level: 'block', rule: 'redacted-content', reason: 'Refusing content containing a redaction marker' })
    }
    if (action.tool === 'edit' && (action.find.includes('[REDACTED]') || action.replace.includes('[REDACTED]'))) {
      findings.push({ level: 'block', rule: 'redacted-content', reason: 'Refusing content containing a redaction marker' })
    }
    evidence = action.tool === 'edit' ? `Find: ${action.find}\nReplace: ${action.replace}` : action.content
  } else if (action.tool === 'delete') {
    findings.push(...await checkPath(ctx.root, action.path))
    if (!findings.length) findings.push({ level: 'ask', rule: 'delete', reason: 'Deletes one file' })
  } else if (action.tool === 'run') {
    if (ctx.unappliedEdits) findings.push({ level: 'block', rule: 'unapplied-edits', reason: 'Run blocked while staged edits are unapplied' })
    findings.push(...checkCommand(action.exe, action.args))
    const cwd = action.cwd ?? '.'
    findings.push(...await checkPath(ctx.root, cwd))
    for (const arg of action.args) {
      findings.push(...await checkPath(ctx.root, arg.replace(/^--[^=]+=/, '')))
    }
    const scripts = await checkPackageScripts(action.exe, action.args, ctx.root)
    findings.push(...scripts.findings)
    evidence = `Command: ${action.exe} ${action.args.join(' ')}\nFolder: ${cwd}` +
      (scripts.scripts ? `\nScripts:\n${scripts.scripts}` : '') +
      (scripts.npmrc ? `\n.npmrc:\n${scripts.npmrc}` : '')
  } else if (action.tool === 'install') {
    if (ctx.unappliedEdits) findings.push({ level: 'block', rule: 'unapplied-edits', reason: 'Install blocked while staged edits are unapplied' })
    findings.push({ level: 'ask', rule: 'install', reason: 'npm package installation requires approval' })
  } else if (action.tool === 'done') {
    findings.push({ level: 'allow', rule: 'done', reason: 'Ends the agent loop' })
  }
  return { findings, evidence: redact(evidence) }
}

export async function execute(action: Action, ctx: GatewayContext): Promise<string> {
  const frozen = structuredClone(action)
  const reportBlocked = (reasons: string[]) => ctx.onBlocked?.(frozen, reasons)
  const log = (level: Level, rules: string[], outcome: string) =>
    ctx.audit.write({ tool: frozen.tool, target: target(frozen), level, rules, outcome })

  let decision: Decision = { level: 'block', findings: [] }
  try {
    if (!ctx.trusted && ['edit', 'create', 'delete', 'run', 'install'].includes(frozen.tool)) {
      reportBlocked(['The workspace is not trusted'])
      return 'Blocked: the workspace is not trusted.'
    }
    const first = await inspect(frozen, ctx)
    decision = decide(first.findings)
    const rules = decision.findings.map((finding) => finding.rule)
    if (decision.level === 'block') {
      reportBlocked(decision.findings.map((finding) => finding.reason))
      await log('block', rules, 'blocked')
      return `Blocked: ${decision.findings.map((finding) => finding.reason).join('; ')}. Do not try to work around this.`
    }
    if (decision.level === 'ask') {
      if (!(await ctx.approvals.request(frozen, decision, first.evidence, ctx.signal))) {
        await log('ask', rules, 'denied')
        return 'Denied by the user. Do not retry it.'
      }
      const again = await inspect(frozen, ctx)
      if (again.evidence !== first.evidence || decide(again.findings).level === 'block') {
        const reasons = decide(again.findings).level === 'block'
          ? again.findings.filter((finding) => finding.level === 'block').map((finding) => finding.reason)
          : ['Action evidence changed after approval']
        reportBlocked(reasons)
        await log('ask', rules, 'changed')
        return 'Blocked: it changed after approval.'
      }
    }
    if (ctx.signal.aborted) return 'Stopped.'
    await log(decision.level, rules, 'started')
    const output = redact(await ctx.tools.run(frozen, ctx))
    await log(decision.level, rules, 'done')
    return output
  } catch (error) {
    ctx.onError?.(frozen, error)
    await log(decision.level, ['error'], 'failed').catch(() => {})
    return `Failed: ${redact(error instanceof Error ? error.message : String(error))}`
  }
}
