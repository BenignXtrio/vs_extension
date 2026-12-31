import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { assertSlackScopes, sendMessage, SlackApiError, SlackOperationError, SlackPermissionError } from '@/lib/slack-operations'
import { missingPermissions } from '@/lib/permissions/check'
import { runTool } from '@/lib/tools/run'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['slack.messages.send'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const body = await request.json().catch(() => null)
  const channel = body && typeof body.channel === 'string' ? body.channel.trim() : ''
  const text = body && typeof body.text === 'string' ? body.text.trim() : ''
  if (!channel || !text) return NextResponse.json({ error: 'channel and text are required' }, { status: 400 })

  const result = await runTool(
    user.id,
    'slack_send_message',
    { channelId: channel, text },
    typeof body?.approval === 'string' ? body.approval : undefined,
  )
  const status =
    result.status === 'denied' ? 403 :
    result.status === 'error' ? result.code : 200
  return NextResponse.json(result, { status })
}