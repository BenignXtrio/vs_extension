import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Approvals } from '../../src/security/approval'
import { Audit } from '../../src/security/audit'
import { execute, inspect as inspectGateway, type GatewayContext } from '../../src/security/gateway'
import type { Action } from '../../src/security/types'

function context(root: string, signal: AbortSignal): GatewayContext {
  const approvals = new Approvals(() => {})
  const audit = new Audit(path.join(root, '.audit'))
  const base: GatewayContext = {
    root,
    trusted: true,
    signal,
    approvals,
    audit,
    staged: new Map(),
    unappliedEdits: false,
    tools: {
      run: async (action) => `${action.tool} completed`,
    },
    inspect: async (action, ctx) => inspectGateway(action, { ...ctx, inspect: undefined }),
  }
  return base
}

test('default gateway inspect delegation permits read and search without recursion', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-inspect-'))
  try {
    await fs.writeFile(path.join(root, 'navbar.tsx'), 'Register')
    const ctx = context(root, new AbortController().signal)

    for (const action of [
      { tool: 'read', path: 'navbar.tsx' },
      { tool: 'search', query: 'Register' },
    ] satisfies Action[]) {
      assert.equal(await execute(action, ctx), `${action.tool} completed`)
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('command execution remains available after a prior request is stopped', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-stop-command-'))
  try {
    const stopped = new AbortController()
    stopped.abort()
    const first = context(root, stopped.signal)
    first.inspect = async () => ({
      findings: [{ level: 'allow', rule: 'test-command', reason: 'Command is permitted for this test' }],
      evidence: '',
    })
    const command: Action = { tool: 'run', exe: 'git', args: ['--version'] }
    assert.equal(await execute(command, first), 'Stopped.')

    const second = context(root, new AbortController().signal)
    second.inspect = first.inspect
    assert.equal(await execute(command, second), 'run completed')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
