import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { assertSlackHistoryScope, getMessage, getPermalink, SlackApiError, SlackOperationError, SlackPermissionError } from '@/lib/slack-operations'
import { missingPermissions } from '@/lib/permissions/check'

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['slack.messages.read'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
  const { channel, timestamp } = await req.json()
  if (!channel || !timestamp) return NextResponse.json({ error: 'channel and timestamp are required' }, { status: 400 })

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) return NextResponse.json({ error: 'Slack not connected', reason: 'not_connected' }, { status: 409 })

  try {
    assertSlackHistoryScope(tokenResult.connection.scope, channel)
    const message = await getMessage(tokenResult.accessToken, channel, timestamp)
    const permalink = await getPermalink(tokenResult.accessToken, channel, timestamp)
    console.info('[slack-message] message loaded', { userId: user.id, channel, timestamp })
    return NextResponse.json({ success: true, message: { ...message, permalink } })
  } catch (error) {
    console.error('[slack-message] error:', error)
    if (error instanceof SlackPermissionError) return NextResponse.json({ error: error.message, reason: 'reauth_required' }, { status: 409 })
    if (error instanceof SlackApiError) {
      return NextResponse.json({ error: error.message, reason: error.status === 401 || error.code === 'missing_scope' ? 'reauth_required' : undefined }, { status: error.status === 401 ? 409 : error.status })
    }
    if (error instanceof SlackOperationError) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ error: 'Failed to get Slack message' }, { status: 500 })
  }
}