import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, recentlySignedIn, signedIn, tooMany } from '@/lib/auth/api'
import { allowed, audit } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

const schema = z
  .object({
    password: z.string().min(12).max(72).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
    name: z.string().trim().min(2).max(80).optional(),
  })
  .strict()
  .refine((data) => data.password || data.email || data.name)

export async function PATCH(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const auth = await signedIn()
  if ('response' in auth) return auth.response
  if (!(await allowed('update_user', auth.user.userId))) return tooMany()

  const { password, email, name } = body.data
  const supabase = await createClient()
  if (password || email) {
    const { data: { user } } = await supabase.auth.getUser()
    if (!recentlySignedIn(user?.last_sign_in_at)) {
      return json(
        { error: 'Sign in again to change this.', reauthRequired: true },
        403,
      )
    }
  }

  const { error } = await supabase.auth.updateUser({
    ...(password && { password }),
    ...(email && { email }),
    ...(name && { data: { full_name: name } }),
  })
  await audit('user_updated', error ? 'failure' : 'success', auth.user.userId)
  if (error) return json({ error: 'Could not update your account.' }, 400)
  if (password) await supabase.auth.signOut({ scope: 'others' })
  return json({
    success: true,
    ...(email && { message: 'Check your email to confirm the new address.' }),
  })
}
