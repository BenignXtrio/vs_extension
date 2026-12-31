import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getGrants } from '@/lib/permissions/store'

export async function GET(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.redirect(new URL('/auth/login', request.url))
  }

  const grants = await getGrants(user.id)
  if (grants.size > 0 && !grants.has('gmail.connect')) {
    return NextResponse.json({ error: 'Denied', missing: ['gmail.connect'] }, { status: 403 })
  }

  return NextResponse.redirect(new URL('/api/gmail/callback', request.url))
}