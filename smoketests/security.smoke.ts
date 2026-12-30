import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { execute, inspect, type GatewayContext } from '../src/security/gateway'
import type { Action } from '../src/security/types'

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smoke-'))
  await fs.writeFile(path.join(root, 'a.ts'), 'export const a = 1\n')
  await fs.writeFile(path.join(root, '.env'), 'X=1\n')
  const ran: Action[] = []
  const ctx: GatewayContext = {
    root, trusted: true, signal: new AbortController().signal,
    approvals: { request: async () => false } as unknown as GatewayContext['approvals'],
    audit: { write: async () => {} } as unknown as GatewayContext['audit'],
    staged: new Map(), unappliedEdits: false,
    tools: { run: async (action) => { ran.push(action); return 'ok' } },
  }
  return { root, ctx, ran }
}

test('reads a normal file, even with a delegating inspect override', async () => {
  const { root, ctx } = await setup()
  ctx.inspect = (action) => inspect(action, { ...ctx, inspect: undefined })
  assert.equal(await execute({ tool: 'read', path: 'a.ts' }, ctx), 'ok')
  await fs.rm(root, { recursive: true })
})

test('blocked and denied actions never reach a tool', async () => {
  const { root, ctx, ran } = await setup()
  const actions: Action[] = [
    { tool: 'read', path: '.env' },
    { tool: 'read', path: '../outside.txt' },
    { tool: 'delete', path: 'a.ts' },
    { tool: 'run', exe: 'node', args: ['-e', '1'] },
  ]
  for (const action of actions) assert.match(await execute(action, ctx), /^(Blocked|Denied)/)
  assert.equal(ran.length, 0)
  await fs.rm(root, { recursive: true })
})
