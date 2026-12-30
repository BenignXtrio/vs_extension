import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runAgentLoop } from '../../src/agent/loop'
import { searchFiles, type SearchCandidate } from '../../src/tools/search'

test('search skips oversized and binary files and caps results from many files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'searcheek-search-'))
  try {
    const oversizedPath = path.join(root, 'oversized.txt')
    const binaryPath = path.join(root, 'binary.txt')
    await fs.writeFile(oversizedPath, 'register '.repeat(130_000))
    await fs.writeFile(binaryPath, Buffer.from([0x72, 0x65, 0x00, 0x67]))

    let checked = 0
    let oversizedRead = false
    const checkedPaths = new Set<string>()
    const candidates: SearchCandidate[] = [
      {
        path: 'oversized.txt',
        size: async () => (await fs.stat(oversizedPath)).size,
        read: async () => {
          oversizedRead = true
          assert.ok(checkedPaths.has('oversized.txt'))
          throw new Error('Oversized file must not be read')
        },
      },
      {
        path: 'binary.txt',
        size: async () => (await fs.stat(binaryPath)).size,
        read: async () => {
          assert.ok(checkedPaths.has('binary.txt'))
          return fs.readFile(binaryPath)
        },
      },
    ]

    for (let index = 0; index < 150; index++) {
      const filePath = `many/file-${index}.txt`
      const target = path.join(root, 'many', `file-${index}.txt`)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, `Register navbar button ${index}\n`)
      candidates.push({
        path: filePath,
        size: async () => (await fs.stat(target)).size,
        read: async () => {
          assert.ok(checkedPaths.has(filePath))
          return fs.readFile(target)
        },
      })
    }

    const output = await searchFiles(candidates, {
      checkPath: async (filePath) => {
        checked++
        checkedPaths.add(filePath)
        return true
      },
      matchesLine: (line) => line.toLowerCase().includes('register'),
    })

    const rows = output.split('\n')
    assert.equal(rows.length, 101)
    assert.equal(rows[0], 'many/file-0.txt:1: Register navbar button 0')
    assert.equal(rows[99], 'many/file-99.txt:1: Register navbar button 99')
    assert.equal(rows[100], '[Search results cut off at 100 matches.]')
    assert.equal(checked, 102)
    assert.equal(oversizedRead, false)
    assert.ok(checkedPaths.has('oversized.txt'))
    assert.ok(checkedPaths.has('binary.txt'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('search reports an individual stack error and continues with later files', async () => {
  const stackFailure = new RangeError('Maximum call stack size exceeded')
  const errors: Array<{ path: string; stack?: string }> = []
  let subsequentFileRead = false
  const output = await searchFiles(
    [
      {
        path: 'failing.txt',
        size: async () => 10,
        read: async () => {
          throw stackFailure
        },
      },
      {
        path: 'valid.txt',
        size: async () => 10,
        read: async () => Buffer.from('Register here'),
      },
    ],
    {
      checkPath: async () => true,
      matchesLine: (line) => line.includes('Register'),
      onFileError: (filePath, error) => {
        errors.push({ path: filePath, stack: error instanceof Error ? error.stack : undefined })
      },
    },
  )

  subsequentFileRead = output.includes('valid.txt')
  assert.equal(subsequentFileRead, true)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].path, 'failing.txt')
  assert.match(errors[0].stack ?? '', /Maximum call stack size exceeded/)
})

test('agent reports a failed search once without retrying it', async () => {
  let asks = 0
  const result = await runAgentLoop({
    prompt: 'Find the navbar button label.',
    system: 'Return one action.',
    signal: new AbortController().signal,
    ask: async () => {
      asks++
      return '{"tool":"search","query":"Register"}'
    },
    execute: async () => 'Failed: Maximum call stack size exceeded',
  })

  assert.equal(asks, 1)
  assert.equal(result.summary, 'Search failed: Maximum call stack size exceeded')
})
