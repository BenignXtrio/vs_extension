import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { createChannelSafely, SlackApiError, SlackOperationError } from '@/lib/slack-operations'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['slack.channels.manage'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const body = await req.json().catch(() => null)
  const name = body && typeof body.name === 'string' ? body.name.trim() : ''
  const isPrivate = Boolean(body?.isPrivate)
  if (!name) return NextResponse.json({ error: 'Channel name is required' }, { status: 400 })

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) {
    return NextResponse.json({ error: 'Slack not connected', reason: 'not_connected' }, { status: 409 })
  }

  try {
    const result = await createChannelSafely(tokenResult.accessToken, name.replace(/^#/, ''), isPrivate)
    if (result.status === 'exists') return NextResponse.json({ type: 'exists', name: name.replace(/^#/, '') })
    return NextResponse.json({ type: 'created', channel: result.channel })
  } catch (error) {
    if (error instanceof SlackApiError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (error instanceof SlackOperationError) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ error: 'Failed to create channel' }, { status: 500 })
  }
}
