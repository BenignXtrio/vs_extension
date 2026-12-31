import { cookies } from 'next/headers'
import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { GITHUB_API, githubHeaders } from '@/lib/github/app'
import { DEFAULT_GRANTS } from '@/lib/permissions/catalog'
import { getGrants, grant } from '@/lib/permissions/store'

export const dynamic = 'force-dynamic'

function adminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) throw new Error('Supabase service role configuration is required')

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

const fail = (request: NextRequest, reason: string) =>
  NextResponse.redirect(new URL(`/settings?github_error=${encodeURIComponent(reason)}`, request.url))

export async function GET(request: NextRequest) {
  const params = new URL(request.url).searchParams
  const code = params.get('code')
  const state = params.get('state')
  const rawInstallationId = params.get('installation_id')
  const installationId = rawInstallationId && /^\d+$/.test(rawInstallationId)
    ? Number(rawInstallationId)
    : Number.NaN

  const cookieStore = await cookies()
  const savedState = cookieStore.get('github_install_state')?.value
  cookieStore.delete('github_install_state')

  if (params.has('error')) return fail(request, 'authorization_denied')
  if (
    !code ||
    !state ||
    !savedState ||
    state !== savedState ||
    !Number.isSafeInteger(installationId) ||
    installationId <= 0
  ) {
    return fail(request, 'invalid_callback')
  }

  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(new URL('/auth/login', request.url))
  const grantsBeforeConnect = await getGrants(user.id)
  if (grantsBeforeConnect.size > 0 && !grantsBeforeConnect.has('github.connect')) {
    return fail(request, 'connect_permission_revoked')
  }

  try {
    const clientId = process.env.GITHUB_CLIENT_ID
    const clientSecret = process.env.GITHUB_CLIENT_SECRET
    if (!clientId || !clientSecret) throw new Error('GitHub OAuth configuration is required')

    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    })
    if (!tokenResponse.ok) return fail(request, 'token_exchange_failed')

    const tokenData = (await tokenResponse.json()) as { access_token?: string }
    if (!tokenData.access_token) return fail(request, 'token_exchange_failed')

    const installationsResponse = await fetch(`${GITHUB_API}/user/installations?per_page=100`, {
      headers: githubHeaders(tokenData.access_token),
    })
    if (!installationsResponse.ok) return fail(request, 'installations_lookup_failed')

    const installationData = (await installationsResponse.json()) as {
      installations?: Array<{
        id: number
        account: { login: string; id: number; type: string; avatar_url: string } | null
        repository_selection: string
        suspended_at: string | null
      }>
    }
    const installation = installationData.installations?.find((item) => item.id === installationId)
    if (!installation?.account) return fail(request, 'installation_not_found')

    const { error } = await adminClient()
      .from('github_installations')
      .upsert(
        {
          user_id: user.id,
          installation_id: installation.id,
          account_login: installation.account.login,
          account_id: installation.account.id,
          account_type: installation.account.type,
          repository_selection: installation.repository_selection,
          avatar_url: installation.account.avatar_url,
          suspended_at: installation.suspended_at,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,installation_id' },
      )

    if (error) throw error

    const grants = await getGrants(user.id)
    if (grants.size === 0 || grants.has('github.connect')) {
      await grant(user.id, DEFAULT_GRANTS.github)
    }

    return NextResponse.redirect(new URL('/settings?github_connected=true', request.url))
  } catch (error) {
    console.error('GitHub callback failed:', error)
    return fail(request, 'connect_failed')
  }
}
