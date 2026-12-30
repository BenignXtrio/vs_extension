import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { assertSlackScopes, sendMessage, SlackApiError, SlackOperationError, SlackPermissionError } from '@/lib/slack-operations'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const channel = body && typeof body.channel === 'string' ? body.channel.trim() : ''
  const text = body && typeof body.text === 'string' ? body.text.trim() : ''
  if (!channel || !text) return NextResponse.json({ error: 'channel and text are required' }, { status: 400 })

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) return NextResponse.json({ error: 'Slack not connected', reason: 'not_connected' }, { status: 409 })

  try {
    assertSlackScopes(tokenResult.connection.scope, ['chat:write'])
    const result = await sendMessage(tokenResult.accessToken, channel, text)
    console.info('[slack-send] message sent', { userId: user.id, channelId: result.channelId, ts: result.ts })
    return NextResponse.json({ success: true, result })
  } catch (error) {
    console.error('[slack-send] error:', { userId: user.id, channel, error })
    if (error instanceof SlackPermissionError) return NextResponse.json({ error: error.message, reason: 'reauth_required' }, { status: 409 })
    if (error instanceof SlackApiError) {
      return NextResponse.json({ error: error.message, reason: error.status === 401 || error.code === 'missing_scope' ? 'reauth_required' : undefined }, { status: error.status === 401 ? 409 : error.status })
    }
    if (error instanceof SlackOperationError) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ error: 'Failed to send Slack message' }, { status: 500 })
  }
}