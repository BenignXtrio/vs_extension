import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody } from '@/lib/auth/api'
import { audit } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  scope: z.enum(['local', 'others', 'global']).default('local'),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ success: true })

  if (body.data.scope !== 'local') {
    const aal = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (
      aal.data?.nextLevel === 'aal2' &&
      aal.data.currentLevel !== 'aal2'
    ) {
      return json({ error: 'Two-factor code required' }, 403)
    }
  }

  const { error } = await supabase.auth.signOut({ scope: body.data.scope })
  await audit(
    `signout_${body.data.scope}`,
    error ? 'failure' : 'success',
    user.id,
  )
  return error
    ? json({ error: 'Could not sign out.' }, 500)
    : json({ success: true })
}
