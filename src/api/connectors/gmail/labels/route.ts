import { NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { GmailApiError, listLabels } from '@/lib/gmail-email-operations'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['gmail.labels.read'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) return NextResponse.json({ error: 'Gmail not connected', reason: tokenResult.reason }, { status: 409 })

  try {
    const labels = (await listLabels(tokenResult.accessToken))
      .filter((label) => label.type === 'user')
      .sort((a, b) => a.name.localeCompare(b.name))
    return NextResponse.json({ labels: labels.map(({ id, name }) => ({ id, name })) })
  } catch (error) {
    console.error('[gmail-labels] failed:', error)
    const status = error instanceof GmailApiError && error.status === 401 ? 409 : 500
    return NextResponse.json({ error: 'Failed to load labels' }, { status })
  }
}