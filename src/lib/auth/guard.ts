import 'server-only'
import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { admin } from '../supabase/admin'

async function requestInfo() {
  const h = await headers()
  return {
    ip: h.get(process.env.CLIENT_IP_HEADER ?? 'x-real-ip')?.trim() || 'unknown',
    userAgent: h.get('user-agent')?.slice(0, 300) ?? null,
  }
}

export async function allowed(
  action: string,
  identifier: string,
  max = 5,
  windowSeconds = 300,
): Promise<boolean> {
  const { ip } = await requestInfo()
  const db = admin()
  for (const [kind, value, limit] of [
    ['id', identifier.toLowerCase(), max],
    ['ip', ip, max * 4],
  ] as const) {
    const key = createHash('sha256')
      .update(`${action}:${kind}:${value}`)
      .digest('hex')
    const { data, error } = await db.rpc('hit_rate_limit', {
      p_key: key,
      p_max: limit,
      p_window_seconds: windowSeconds,
    })
    if (error || data !== true) return false
  }
  return true
}

export async function audit(
  action: string,
  outcome: 'success' | 'failure',
  userId?: string,
): Promise<void> {
  const { ip, userAgent } = await requestInfo()
  const { error } = await admin()
    .from('security_audit_log')
    .insert({ action, outcome, user_id: userId ?? null, ip, user_agent: userAgent })
  if (error) console.error('Audit write failed', error.code)
}
