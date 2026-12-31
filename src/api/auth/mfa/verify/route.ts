import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, tooMany } from '@/lib/auth/api'
import { createBackupCodes } from '@/lib/auth/backup-codes'
import { allowed, audit } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  factorId: z.string().uuid(),
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'Unauthorized' }, 401)
  if (!(await allowed('totp', user.id))) return tooMany()

  const factors = (await supabase.auth.mfa.listFactors()).data?.all ?? []
  const firstSetup =
    factors.find((factor) => factor.id === body.data.factorId)?.status === 'unverified'
  const hadFactor = factors.some((factor) => factor.status === 'verified')

  if (firstSetup && hadFactor) {
    const aal = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (aal.data?.currentLevel !== 'aal2') {
      return json({ error: 'Two-factor code required' }, 403)
    }
  }

  const { error } = await supabase.auth.mfa.verify(body.data)
  await audit(
    firstSetup ? 'mfa_enabled' : 'mfa_verify',
    error ? 'failure' : 'success',
    user.id,
  )
  if (error) return json({ error: 'That code did not work.' }, 400)

  return json({
    success: true,
    ...(
      firstSetup &&
      !hadFactor &&
      { backupCodes: await createBackupCodes(user.id) }
    ),
  })
}
