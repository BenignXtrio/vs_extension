import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, tooMany } from '@/lib/auth/api'
import { allowed, audit } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(72),
  captchaToken: z.string().optional(),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const { email, password, captchaToken } = body.data
  if (!(await allowed('login', email))) return tooMany()

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken },
  })
  await audit('login', error ? 'failure' : 'success', data.user?.id)
  if (error) return json({ error: 'Invalid email or password.' }, 401)

  const aal = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  return json({
    success: true,
    mfaRequired: aal.data?.nextLevel === 'aal2',
  })
}
