import assert from 'node:assert/strict'
import { test } from 'node:test'

const url = process.env.SMOKE_API_URL

test('API rejects a request without a token', { skip: !url && 'set SMOKE_API_URL' }, async () => {
  const res = await fetch(url!, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'ping' }),
  })
  assert.equal(res.status, 401)
})
