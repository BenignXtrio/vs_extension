import assert from 'node:assert/strict'
import { test } from 'node:test'
import { configureLogger, createLogger, formatEntry, type Entry } from '../../src/logger'

const out: Entry[] = []
configureLogger({ level: 'info', sink: (entry) => out.push(entry) })
const last = () => formatEntry(out[out.length - 1]!)

test('logger filters levels, redacts sensitive data and does not throw', () => {
  const log = createLogger('Test')
  log.debug('hidden')
  assert.equal(out.length, 0)
  log.info('call Bearer abcdefgh12345678', {
    apiKey: 'x1',
    prompt: 'private',
    total_tokens: 7,
    url: 'postgres://u:pw123@h/d',
  })
  for (const secret of ['abcdefgh', 'x1', 'private', 'pw123']) assert.ok(!last().includes(secret), secret)
  assert.ok(last().includes('"total_tokens":7'))

  const loop: Record<string, unknown> = { n: 1n }
  loop.self = loop
  log.error('loop', loop, new Error('key sk-abcdefghijklmnopqrstuv'))
  assert.ok(!last().includes('abcdefghij') && last().includes('Truncated'))
  log.child({ requestId: 'r1' }).warn('child')
  assert.ok(last().includes('r1'))
  configureLogger({ sink: () => { throw new Error('broken') } })
  assert.doesNotThrow(() => log.error('still fine'))
  assert.equal(out.filter((entry) => entry.level === 'error').length, 1)
  assert.ok(!out.map(formatEntry).join('\n').includes('sk-abcdefghijklmnopqrstuv'))
})
