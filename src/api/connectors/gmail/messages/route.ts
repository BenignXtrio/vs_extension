import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getGmailConnection, buildGmailClient } from '@/lib/gmail/client'
import { extractMessageBody, getHeader } from '@/lib/gmail/extract'
import { missingPermissions } from '@/lib/permissions/check'

export async function GET(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['gmail.messages.read'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
  const params = new URL(request.url).searchParams
  const connectionId = params.get('connectionId')
  if (!connectionId) return NextResponse.json({ error: 'connectionId is required' }, { status: 400 })
  const connection = await getGmailConnection(user.id, connectionId)
  if (!connection) return NextResponse.json({ error: 'Connection not found' }, { status: 404 })
  const gmail = await buildGmailClient(connection)
  const listed = await gmail.users.messages.list({ userId: 'me', maxResults: Math.min(Number(params.get('limit') || 20), 50) })
  const ids = (listed.data.messages || []).map(message => message.id).filter((id): id is string => Boolean(id))
  const messages = []
  for (let index = 0; index < ids.length; index += 10) {
    const batch = await Promise.all(ids.slice(index, index + 10).map(id => gmail.users.messages.get({ userId: 'me', id, format: 'full' })))
    messages.push(...batch.map(({ data }) => ({ id: data.id, threadId: data.threadId, subject: getHeader(data.payload?.headers, 'Subject'), from: getHeader(data.payload?.headers, 'From'), date: getHeader(data.payload?.headers, 'Date'), body: extractMessageBody(data.payload) })))
  }
  return NextResponse.json({ messages })
}