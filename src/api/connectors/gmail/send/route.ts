import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { sendEmail } from '@/lib/gmail-email-operations'

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { to, subject, body } = await req.json()
  if (!to || !subject || !body) {
    return NextResponse.json({ error: 'to, subject, and body are required' }, { status: 400 })
  }

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) {
    return NextResponse.json(
      {
        error: tokenResult.reason === 'reauth_required'
          ? 'Your Gmail connection has expired. Please reconnect in Settings.'
          : 'Gmail not connected. Reconnect in Settings.',
        reason: tokenResult.reason,
      },
      { status: 409 },
    )
  }

  try {
    const result = await sendEmail(tokenResult.accessToken, { to, subject, body })
    return NextResponse.json({ success: true, messageId: result.messageId, threadId: result.threadId })
  } catch (err) {
    console.error('[gmail-send] Gmail API error:', err)
    return NextResponse.json({ error: 'Failed to send email' }, { status: 500 })
  }
}
