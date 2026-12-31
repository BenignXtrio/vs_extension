import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody } from '@/lib/auth/api'
import { safeNext } from '@/lib/auth/safe-next'
import { env } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  provider: z.enum(['google', 'github']),
  redirect: z.string().optional(),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const next = encodeURIComponent(safeNext(body.data.redirect))

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: body.data.provider,
    options: {
      redirectTo: `${env('NEXT_PUBLIC_APP_URL')}/api/auth/callback?next=${next}`,
      skipBrowserRedirect: true,
    },
  })
  if (error || !data.url) {
    return json({ error: 'Could not start sign-in.' }, 500)
  }
  return json({ url: data.url })
}
