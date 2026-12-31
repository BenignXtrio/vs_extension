import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { encrypt } from '@/lib/gmail/crypto'
import { DEFAULT_GRANTS } from '@/lib/permissions/catalog'
import { getGrants, grant } from '@/lib/permissions/store'

export const runtime = 'nodejs'

const REDIRECT_URI = process.env.SLACK_REDIRECT_URI || `${process.env.NEXT_PUBLIC_APP_URL}/api/slack/callback`

// Extended scopes to support all Slack API operations
const USER_SCOPES = [
  // Channel history & access
  'channels:history',
  'channels:read',
  'channels:write',
  // Private channel history & access
  'groups:history',
  'groups:read',
  'groups:write',
  // Direct message history
  'im:history',
  'im:write',
  // Group DM history
  'mpim:history',
  // Chat operations
  'chat:write',
  // Message search
  'search:read',
  // User info
  'users:read',
  'users:read.email',
  // Reactions
  'reactions:write',
  'reactions:read',
  // Emoji
  'emoji:read',
].join(',')

type SlackOAuthResponse = {
  ok?: boolean
  error?: string
  team?: { id?: string; name?: string }
  authed_user?: { id?: string; access_token?: string; scope?: string }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const stateParam = url.searchParams.get('state')
  const errorParam = url.searchParams.get('error')

  try {
    const supabase = await createServerClient_()
    const { data: { user } } = await supabase.auth.getUser()

    // Redirect to login if not authenticated
    if (!user) {
      return NextResponse.redirect(new URL('/auth/login', req.url))
    }

    const existingGrants = await getGrants(user.id)
    if (existingGrants.size > 0 && !existingGrants.has('slack.connect')) {
      return NextResponse.json({ error: 'Denied', missing: ['slack.connect'] }, { status: 403 })
    }

    // No code = first step of OAuth flow, redirect to Slack authorization
    if (!code) {
      const state = crypto.randomBytes(16).toString('hex')
      const authUrl = new URL('https://slack.com/oauth/v2/authorize')
      authUrl.searchParams.set('client_id', process.env.SLACK_CLIENT_ID!)
      authUrl.searchParams.set('redirect_uri', REDIRECT_URI)
      authUrl.searchParams.set('user_scope', USER_SCOPES)
      authUrl.searchParams.set('state', state)

      const response = NextResponse.redirect(authUrl.toString())
      response.cookies.set('slack_oauth_state', state, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 600,
        path: '/',
      })
      return response
    }

    // User cancelled OAuth
    if (errorParam) {
      return NextResponse.redirect(
        new URL(`/settings?slack=error&reason=${encodeURIComponent(errorParam)}`, req.url)
      )
    }

    // Validate state parameter for CSRF protection
    const storedState = req.cookies.get('slack_oauth_state')?.value
    if (!storedState || storedState !== stateParam) {
      return NextResponse.redirect(new URL('/settings?slack=error&reason=state_mismatch', req.url))
    }

    // Exchange authorization code for access token
    const tokenRes = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.SLACK_CLIENT_ID!,
        client_secret: process.env.SLACK_CLIENT_SECRET!,
        redirect_uri: REDIRECT_URI,
      }),
    })

    const data = (await tokenRes.json()) as SlackOAuthResponse

    // Check if token exchange was successful
    if (!data.ok) {
      console.error('[slack-callback] token exchange failed:', data.error)
      return NextResponse.redirect(
        new URL(
          `/settings?slack=error&reason=${encodeURIComponent(data.error || 'token_exchange_failed')}`,
          req.url
        )
      )
    }

    // Validate that we received a user token
    const authedUser = data.authed_user
    if (!authedUser?.access_token) {
      console.error('[slack-callback] no user token received')
      return NextResponse.redirect(new URL('/settings?slack=error&reason=no_user_token', req.url))
    }

    // Store encrypted token in Supabase
    const { error: dbError } = await supabase.from('slack_connections').upsert(
      {
        user_id: user.id,
        access_token: encrypt(authedUser.access_token),
        team_id: data.team?.id || null,
        team_name: data.team?.name || null,
        slack_user_id: authedUser.id || null,
        scope: authedUser.scope || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,team_id' }
    )

    if (dbError) {
      console.error('[slack-callback] database error:', dbError)
      return NextResponse.redirect(new URL('/settings?slack=error&reason=database_error', req.url))
    }

    const grants = await getGrants(user.id)
    if (grants.size === 0 || grants.has('slack.connect')) {
      await grant(user.id, DEFAULT_GRANTS.slack)
    }

    // Success - redirect with success message and clear state cookie
    const response = NextResponse.redirect(new URL('/settings?slack=connected', req.url))
    response.cookies.delete('slack_oauth_state')
    return response
  } catch (error) {
    console.error('[slack-callback] unexpected error:', error)
    return NextResponse.redirect(new URL('/settings?slack=error&reason=unknown', req.url))
  }
}