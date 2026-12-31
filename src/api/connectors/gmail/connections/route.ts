import { NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { missingPermissions } from '@/lib/permissions/check'

export async function GET() {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const missing = await missingPermissions(user.id, ['gmail.connections.read'])
  if (missing.length) {
    return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
  }

  const { data, error } = await supabase
    .from('gmail_connections')
    .select('id, email_address')
    .eq('user_id', user.id)

  if (error) {
    return NextResponse.json({ error: 'Failed to load connections' }, { status: 500 })
  }

  return NextResponse.json({ connections: data || [] })
}