import { NextRequest } from 'next/server'
import { z } from 'zod'
import { json, readBody, signedIn, tooMany } from '@/lib/auth/api'
import { allowed } from '@/lib/auth/guard'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  const body = await readBody(request, z.object({}))
  if ('response' in body) return body.response
  const auth = await signedIn()
  if ('response' in auth) return auth.response
  if (!(await allowed('mfa_enroll', auth.user.userId))) return tooMany()

  const supabase = await createClient()
  const factors = (await supabase.auth.mfa.listFactors()).data?.all ?? []
  for (const factor of factors.filter((item) => item.status === 'unverified')) {
    await supabase.auth.mfa.unenroll({ factorId: factor.id })
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
  })
  if (error) return json({ error: 'Could not start setup.' }, 400)
  return json({
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  })
}
