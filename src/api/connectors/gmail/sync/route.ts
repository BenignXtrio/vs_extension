import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getGmailConnection } from '@/lib/gmail/client'
import { syncGmailConnection } from '@/lib/gmail/sync'
import { missingPermissions } from '@/lib/permissions/check'

export const maxDuration = 300

export async function POST(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['gmail.mailbox.sync'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
  const { connectionId } = await request.json()
  if (!connectionId) return NextResponse.json({ error: 'connectionId is required' }, { status: 400 })
  const connection = await getGmailConnection(user.id, connectionId)
  if (!connection) return NextResponse.json({ error: 'Connection not found' }, { status: 404 })
  try { return NextResponse.json(await syncGmailConnection(connection)) } catch (error) {
    console.error('Gmail sync failed:', error)
    return NextResponse.json({ error: 'Gmail sync failed' }, { status: 500 })
  }
}