import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { consumeApproval } from './store'

const TTL_MS = 5 * 60 * 1000

function sign(payload: string): Buffer {
  const secret = process.env.TOOL_APPROVAL_SECRET
  if (!secret || secret.length < 32) {
    throw new Error('TOOL_APPROVAL_SECRET must be at least 32 characters')
  }
  return createHmac('sha256', secret).update(payload).digest()
}

const digest = (input: unknown) =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex')

export function createApproval(userId: string, tool: string, input: unknown): string {
  const payload = Buffer.from(
    JSON.stringify({
      id: randomUUID(),
      userId,
      tool,
      input: digest(input),
      exp: Date.now() + TTL_MS,
    }),
  ).toString('base64url')
  return `${payload}.${sign(payload).toString('base64url')}`
}

export async function redeemApproval(
  token: string,
  userId: string,
  tool: string,
  input: unknown,
): Promise<boolean> {
  const [payload, mac] = token.split('.')
  if (!payload || !mac) return false

  const given = Buffer.from(mac, 'base64url')
  const expected = sign(payload)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false

  const approval = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  ) as { id: string; userId: string; tool: string; input: string; exp: number }
  if (
    approval.userId !== userId ||
    approval.tool !== tool ||
    approval.input !== digest(input) ||
    approval.exp < Date.now()
  ) return false

  return consumeApproval(approval.id, new Date(approval.exp))
}
