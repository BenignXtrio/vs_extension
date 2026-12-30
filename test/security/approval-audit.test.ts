import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Approvals } from '../../src/security/approval'
import { Audit } from '../../src/security/audit'
import { execute, type GatewayContext } from '../../src/security/gateway'
import type { Action, Decision, Finding } from '../../src/security/types'

test('approval deny, timeout, abort and double answer', async () => {
  const approvals = new Approvals(() => {})
  const action: Action = { tool: 'read', path: 'a.txt' }
  const decision: Decision = { level: 'ask', findings: [{ level: 'ask', rule: 'test', reason: 'test' }] }

  const denied = approvals.request(action, decision, '', new AbortController().signal, 5)
  assert.equal(await denied, false)

  const abort = new AbortController()
  const aborted = approvals.request(action, decision, '', abort.signal)
  abort.abort()
  assert.equal(await aborted, false)

  let answeredId = ''
  const once = new Approvals((id) => { answeredId = id })
  const promise = once.request(action, decision, '', new AbortController().signal)
  once.answer(answeredId, true)
  once.answer(answeredId, false)
  assert.equal(await promise, true)
})

test('audit writes JSON lines without action content', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-audit-'))
  const audit = new Audit(dir)
  await audit.write({ tool: 'run', target: 'git', level: 'ask', rules: ['command'], outcome: 'done' })
  const text = await fs.readFile(path.join(dir, 'searcheek-code-audit.jsonl'), 'utf8')
  assert.ok(!text.includes('secret-content'))
  assert.match(text, /"tool":"run"/)
  await fs.rm(dir, { recursive: true, force: true })
})

test('block never reaches tool and evidence change blocks execution', async () => {
  let calls = 0
  let blockedLog = ''
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-gateway-'))
  const audit = new Audit(dir)
  const approvals = new Approvals(() => {})
  const ctx: GatewayContext = {
    root: dir,
    trusted: true,
    signal: new AbortController().signal,
    approvals,
    audit,
    staged: new Map(),
    unappliedEdits: false,
    tools: { run: async () => { calls++; return 'ran' } },
    onBlocked: (action, reasons) => { blockedLog = `${action.tool} ${'path' in action ? action.path : ''}: ${reasons.join('; ')}` },
    inspect: async () => ({
      findings: [{ level: 'block', rule: 'test-block', reason: 'blocked' }],
      evidence: '',
    }),
  }
  const result = await execute({ tool: 'delete', path: 'a.txt' }, ctx)
  assert.match(result, /^Blocked:/)
  assert.equal(calls, 0)
  assert.equal(blockedLog, 'delete a.txt: blocked')

  let approvalCalls = 0
  let changingApprovals: Approvals
  changingApprovals = new Approvals((id) => changingApprovals.answer(id, true))
  const changingCtx: GatewayContext = {
    ...ctx,
    approvals: changingApprovals,
    inspect: (async () => {
      approvalCalls++
      return { findings: [{ level: 'ask', rule: 'test', reason: 'test' } as Finding], evidence: String(approvalCalls) }
    }),
  }
  const changing = execute({ tool: 'edit', path: 'a.txt', find: 'a', replace: 'b' }, changingCtx)
  assert.equal(await changing, 'Blocked: it changed after approval.')
  await fs.rm(dir, { recursive: true, force: true })
})
