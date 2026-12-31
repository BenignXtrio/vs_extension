import { NextRequest, NextResponse } from 'next/server'
import { safeNext } from '@/lib/auth/safe-next'
import { env } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const app = env('NEXT_PUBLIC_APP_URL')
  const code = request.nextUrl.searchParams.get('code')
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      return NextResponse.redirect(
        new URL(
          safeNext(request.nextUrl.searchParams.get('next')),
          app,
        ),
      )
    }
  }
  return NextResponse.redirect(new URL('/auth/login?error=link', app))
}
