import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { GitHubApiError } from '@/lib/github/app'
import { listInstallationRepos } from '@/lib/github/push'
import { missingPermissions } from '@/lib/permissions/check'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['github.repos.read'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const params = new URL(request.url).searchParams
  const rawInstallationId = params.get('installationId')
  const installationId = rawInstallationId && /^\d+$/.test(rawInstallationId)
    ? Number(rawInstallationId)
    : Number.NaN
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    return NextResponse.json({ error: 'Invalid installation' }, { status: 400 })
  }

  const { data: row, error } = await supabase
    .from('github_installations')
    .select('id, suspended_at')
    .eq('installation_id', installationId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (error) return NextResponse.json({ error: 'Could not verify GitHub connection' }, { status: 500 })
  if (!row || row.suspended_at) return NextResponse.json({ error: 'GitHub connection not found' }, { status: 404 })

  try {
    const repositories = await listInstallationRepos(installationId, params.get('q') ?? '')
    return NextResponse.json({ repositories })
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 401) {
      return NextResponse.json({ error: 'GitHub could not authenticate this installation. Reconnect GitHub in Settings.' }, { status: 401 })
    }
    if (error instanceof GitHubApiError && error.status === 404) {
      return NextResponse.json({ error: 'This GitHub installation is no longer available. Reconnect GitHub in Settings.' }, { status: 404 })
    }
    console.error('GitHub repositories failed:', error)
    return NextResponse.json(
      {
        error: 'Could not load repositories',
        ...(process.env.NODE_ENV !== 'production' && {
          detail: error instanceof Error ? error.message : String(error),
        }),
      },
      { status: 502 },
    )
  }
}
