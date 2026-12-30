import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { GmailScopeError, trashEmail, trashEmails } from '@/lib/gmail-email-operations'

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { messageId, messageIds } = await req.json()
  const idsToDelete = Array.isArray(messageIds)
    ? messageIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : typeof messageId === 'string' && messageId.trim()
      ? [messageId]
      : []

  if (idsToDelete.length === 0) {
    return NextResponse.json({ error: 'messageId or messageIds is required' }, { status: 400 })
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
    if (idsToDelete.length === 1 && !Array.isArray(messageIds)) {
      await trashEmail(tokenResult.accessToken, idsToDelete[0])
    } else {
      await trashEmails(tokenResult.accessToken, idsToDelete)
    }
    return NextResponse.json({ success: true, count: idsToDelete.length })
  } catch (err) {
    console.error('[gmail-delete] Gmail API error:', err)
    if (err instanceof GmailScopeError) {
      return NextResponse.json(
        {
          error: 'Your Gmail connection needs additional permissions to delete emails. Please reconnect Gmail in Settings.',
          reason: 'insufficient_scope',
        },
        { status: 403 },
      )
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete email' },
      { status: 500 },
    )
  }
}