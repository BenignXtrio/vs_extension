import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { createServerClient_ } from '@/app/lib/supabase-server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001'
  if (!user) return NextResponse.redirect(new URL('/auth/login', baseUrl))

  const slug = process.env.GITHUB_APP_SLUG
  if (!slug) throw new Error('GITHUB_APP_SLUG is not set')

  const state = crypto.randomUUID()
  const cookieStore = await cookies()
  cookieStore.set('github_install_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`)
  url.searchParams.set('state', state)
  return NextResponse.redirect(url)
}
