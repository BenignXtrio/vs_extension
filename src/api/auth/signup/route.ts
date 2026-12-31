import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, tooMany } from '@/lib/auth/api'
import { allowed, audit } from '@/lib/auth/guard'
import { env } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(12).max(72),
  name: z.string().trim().min(2).max(80),
  captchaToken: z.string().optional(),
})

export async function POST(request: NextRequest) {
  const body = await readBody(request, schema)
  if ('response' in body) return body.response
  const { email, password, name, captchaToken } = body.data
  if (!(await allowed('signup', email, 3))) return tooMany()

  const supabase = await createClient()
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: name },
      captchaToken,
      emailRedirectTo: `${env('NEXT_PUBLIC_APP_URL')}/api/auth/callback`,
    },
  })
  await audit('signup', error ? 'failure' : 'success')
  return json({
    message: 'If that address can be used, we sent you an email.',
  })
}
