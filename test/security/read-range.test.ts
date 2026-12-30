import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAction } from '../../src/agent/actions'
import { formatReadResult } from '../../src/tools/read'

test('read action accepts valid optional ranges and rejects invalid line numbers', () => {
  assert.deepEqual(parseAction({ tool: 'read', path: 'large.ts', startLine: 11, endLine: 20 }), {
    tool: 'read',
    path: 'large.ts',
    startLine: 11,
    endLine: 20,
  })
  for (const action of [
    { tool: 'read', path: 'large.ts', startLine: 0 },
    { tool: 'read', path: 'large.ts', endLine: -1 },
    { tool: 'read', path: 'large.ts', startLine: 20, endLine: 19 },
    { tool: 'read', path: 'large.ts', startLine: 1.5 },
  ]) {
    assert.equal(parseAction(action), undefined)
  }
})

test('a 3,000-line file can be read in contiguous ranges with real line numbers', () => {
  const content = Array.from({ length: 3_000 }, (_, index) => `line-${index + 1}`).join('\n')
  const pages = [
    formatReadResult('large.ts', content, { startLine: 1, endLine: 1_000, maxChars: 30_000 }),
    formatReadResult('large.ts', content, { startLine: 1_001, endLine: 2_000, maxChars: 30_000 }),
    formatReadResult('large.ts', content, { startLine: 2_001, endLine: 3_000, maxChars: 30_000 }),
  ]

  assert.match(pages[0], /^large\.ts:\n1: line-1\n/)
  assert.ok(pages[0].includes('1000: line-1000\nShowing lines 1-1000 of 3000. To continue, read with startLine 1001.'))
  assert.ok(pages[1].includes('1001: line-1001\n'))
  assert.ok(pages[1].includes('2000: line-2000\nShowing lines 1001-2000 of 3000. To continue, read with startLine 2001.'))
  assert.ok(pages[2].includes('2001: line-2001\n'))
  assert.ok(pages[2].includes('3000: line-3000\nShowing lines 2001-3000 of 3000. To continue, read with startLine 3001.'))
})

test('read output truncates only on line boundaries and preserves its continuation note', () => {
  const content = Array.from({ length: 500 }, (_, index) => `line-${index + 1}`).join('\n')
  const result = formatReadResult('large.ts', content, { maxChars: 180 })
  const note = result.slice(result.lastIndexOf('\nShowing lines ') + 1)
  const match = note.match(/^Showing lines 1-(\d+) of 500\. To continue, read with startLine (\d+)\.$/)
  assert.ok(match)
  assert.equal(Number(match[2]), Number(match[1]) + 1)
  assert.ok(result.length <= 180)
  assert.ok(result.includes(`\n${match[1]}: line-${match[1]}\nShowing lines`))
})
