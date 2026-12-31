import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, tooMany } from '@/lib/auth/api'
import { allowed } from '@/lib/auth/guard'
import { env } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  captchaToken: z.string().optional(),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const { email, captchaToken } = body.data
  if (!(await allowed('resend', email, 3))) return tooMany()

  const supabase = await createClient()
  await supabase.auth.resend({
    type: 'signup',
    email,
    options: {
      captchaToken,
      emailRedirectTo: `${env('NEXT_PUBLIC_APP_URL')}/api/auth/callback`,
    },
  })
  return json({
    message: 'If that address needs verifying, we sent you an email.',
  })
}
