import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, tooMany } from '@/lib/auth/api'
import { allowed } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  factorId: z.string().uuid().optional(),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'Unauthorized' }, 401)
  if (!(await allowed('mfa_challenge', user.id, 10))) return tooMany()

  const factors = await supabase.auth.mfa.listFactors()
  const factorId =
    body.data.factorId ?? factors.data?.totp[0]?.id
  if (!factorId) return json({ error: '2FA is not set up.' }, 400)

  const { data, error } = await supabase.auth.mfa.challenge({ factorId })
  if (error) return json({ error: 'Could not start the check.' }, 400)
  return json({ factorId, challengeId: data.id })
}
