import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { GitHubApiError } from '@/lib/github/app'
import { listBranches } from '@/lib/github/push'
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
  const repoFullName = params.get('repo') ?? ''
  if (!Number.isSafeInteger(installationId) || installationId <= 0 ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoFullName)) {
    return NextResponse.json({ error: 'Invalid installation or repository' }, { status: 400 })
  }

  const { data: installation, error } = await supabase
    .from('github_installations')
    .select('id, suspended_at')
    .eq('installation_id', installationId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'Could not verify GitHub connection' }, { status: 500 })
  if (!installation || installation.suspended_at) {
    return NextResponse.json({ error: 'GitHub connection not found' }, { status: 404 })
  }

  const [owner, repo] = repoFullName.split('/')
  try {
    const branches = await listBranches(installationId, owner, repo)
    return NextResponse.json({ branches })
  } catch (error) {
    console.error('GitHub branch listing failed:', error instanceof Error ? error.message : 'Unknown error')
    if (error instanceof GitHubApiError && error.status === 401) {
      return NextResponse.json({ error: 'GitHub could not authenticate this installation. Reconnect GitHub in Settings.' }, { status: 401 })
    }
    if (error instanceof GitHubApiError && error.status === 404) {
      return NextResponse.json({ error: 'Repository or GitHub installation is no longer available.' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Could not load branches' }, { status: 502 })
  }
}
