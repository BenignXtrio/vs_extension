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
  if (!(await allowed('forgot', email, 3))) return tooMany()

  const supabase = await createClient()
  await supabase.auth.resetPasswordForEmail(email, {
    captchaToken,
    redirectTo: `${env('NEXT_PUBLIC_APP_URL')}/api/auth/callback?next=/auth/reset-password`,
  })
  return json({
    message: 'If an account exists, we sent you a reset link.',
  })
}
