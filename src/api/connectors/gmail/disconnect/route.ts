import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { decrypt } from '@/lib/gmail/crypto'
import { missingPermissions } from '@/lib/permissions/check'

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const missing = await missingPermissions(user.id, ['gmail.disconnect'])
  if (missing.length) {
    return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
  }

  const { connectionId } = await req.json()
  if (!connectionId) {
    return NextResponse.json({ error: 'connectionId required' }, { status: 400 })
  }

  const { data: connection } = await supabase
    .from('gmail_connections')
    .select('*')
    .eq('id', connectionId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!connection) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 })
  }

  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: decrypt(connection.access_token) }),
    })
  } catch (err) {
    console.warn('[gmail-disconnect] revoke failed (continuing):', err)
  }

  const { error: deleteError } = await supabase
    .from('gmail_connections')
    .delete()
    .eq('id', connectionId)
    .eq('user_id', user.id)

  if (deleteError) {
    return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}