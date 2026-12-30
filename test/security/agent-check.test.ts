import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { newErrors, markProposalIncomplete } from '../../src/agent/check'
import { stepLimitReason } from '../../src/agent/limits'

async function withWorkspace(run: (root: string) => Promise<void>): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-agent-check-'))
  try {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { typescript: '~5.9.3' } }))
    await fs.writeFile(path.join(root, 'baseline.ts'), 'export {}\n')
    await run(root)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

const typescriptLib = path.dirname(require.resolve('typescript'))

test('staged TSX with an unimported icon reports the missing name', async () => {
  await withWorkspace(async (root) => {
    const file = path.join(root, 'Navbar.tsx')
    const errors = newErrors(root, [{ path: file, before: null, after: 'const icon = <ChevronRight />;' }], typescriptLib)

    assert.ok(errors.some((error) => error.code === 2304 && error.message.includes('ChevronRight')))
  })
})

test('staged imports from undeclared framer-motion are reported for approval', async () => {
  await withWorkspace(async (root) => {
    const file = path.join(root, 'animation.ts')
    const errors = newErrors(
      root,
      [{ path: file, before: null, after: "import { AnimatePresence } from 'framer-motion';\nvoid AnimatePresence;" }],
      typescriptLib,
    )

    assert.ok(errors.some((error) => error.code === 90001 && error.message.includes('framer-motion')))
  })
})

test('pre-existing compiler errors are not reported as new', async () => {
  await withWorkspace(async (root) => {
    const file = path.join(root, 'existing.ts')
    const before = 'const value = existingMissingName;\n'
    const errors = newErrors(
      root,
      [{ path: file, before, after: `${before}// unrelated staged change\n` }],
      typescriptLib,
    )

    assert.deepEqual(errors, [])
  })
})

test('an exhausted step limit marks the proposal incomplete', () => {
  const reason = stepLimitReason(5)
  const proposal = markProposalIncomplete({ id: 1, files: [] }, reason)

  assert.equal(proposal.incomplete, true)
  assert.equal(proposal.incompleteReason, 'Reached the 5-step limit before the agent returned done.')
})
