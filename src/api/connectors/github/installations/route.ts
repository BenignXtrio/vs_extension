import { NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { missingPermissions } from '@/lib/permissions/check'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['github.connections.read'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const { data, error } = await supabase
    .from('github_installations')
    .select('id, installation_id, account_login, account_type, repository_selection, avatar_url, suspended_at, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: 'Failed to load installations' }, { status: 500 })

  const params = new URL(request.url).searchParams
  const codeSessionId = params.get('codeSessionId')
  if (!codeSessionId) return NextResponse.json({ installations: data })
  if (!/^[0-9a-f-]{36}$/i.test(codeSessionId)) {
    return NextResponse.json({ error: 'Invalid Code session' }, { status: 400 })
  }

  const { data: session, error: sessionError } = await supabase
    .from('radar_code_sessions')
    .select('id')
    .eq('id', codeSessionId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (sessionError) return NextResponse.json({ error: 'Could not verify Code session' }, { status: 500 })
  if (!session) return NextResponse.json({ error: 'Code session not found' }, { status: 404 })

  const { data: lastPush, error: pushError } = await supabase
    .from('github_push_events')
    .select('installation_id')
    .eq('user_id', user.id)
    .eq('code_session_id', codeSessionId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (pushError) return NextResponse.json({ error: 'Could not load GitHub push history' }, { status: 500 })

  return NextResponse.json({
    installations: data,
    latestInstallationId: lastPush?.installation_id ?? null,
  })
}
