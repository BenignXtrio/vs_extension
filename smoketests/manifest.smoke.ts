import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))

test('manifest points to a built extension', () => {
  assert.ok(manifest.engines?.vscode)
  assert.ok(existsSync(manifest.main), `${manifest.main} is missing: run the build first`)
})

test('API URL setting cannot be changed by a repository', () => {
  const properties = [manifest.contributes?.configuration].flat().reduce((all, c) => ({ ...all, ...c?.properties }), {})
  assert.equal(properties['searcheek.codeApiUrl']?.scope, 'machine')
})
