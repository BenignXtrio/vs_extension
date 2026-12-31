import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { encrypt } from '@/lib/gmail/crypto'
import { getGrants, grant } from '@/lib/permissions/store'
import { DEFAULT_GRANTS } from '@/lib/permissions/catalog'

export const runtime = 'nodejs'

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID!
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET!
const REDIRECT_URI = process.env.GOOGLE_GMAIL_REDIRECT_URI!

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  // Existing stored tokens do not gain this scope automatically; users must reconnect.
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ')

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const stateParam = url.searchParams.get('state')
  const errorParam = url.searchParams.get('error')

  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.redirect(new URL('/auth/login', req.url))
  }

  if (!code) {
    const state = crypto.randomBytes(16).toString('hex')
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    authUrl.searchParams.set('client_id', GOOGLE_CLIENT_ID)
    authUrl.searchParams.set('redirect_uri', REDIRECT_URI)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('access_type', 'offline')
    authUrl.searchParams.set('prompt', 'consent')
    authUrl.searchParams.set('scope', SCOPES)
    authUrl.searchParams.set('state', state)

    const response = NextResponse.redirect(authUrl.toString())
    response.cookies.set('gmail_oauth_state', state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 600,
      path: '/',
    })
    return response
  }

  if (errorParam) {
    return NextResponse.redirect(new URL(`/settings?gmail=error&reason=${errorParam}`, req.url))
  }

  const cookieState = req.cookies.get('gmail_oauth_state')?.value
  if (!cookieState || cookieState !== stateParam) {
    return NextResponse.redirect(new URL('/settings?gmail=error&reason=state_mismatch', req.url))
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    })

    if (!tokenRes.ok) {
      throw new Error(await tokenRes.text())
    }

    const tokens = (await tokenRes.json()) as {
      access_token: string
      refresh_token?: string
      expires_in: number
      scope: string
    }

    if (!tokens.refresh_token) {
      return NextResponse.redirect(new URL('/settings?gmail=error&reason=no_refresh_token', req.url))
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    })
    const profile = (await profileRes.json()) as { email?: string }
    const expiryDate = Date.now() + tokens.expires_in * 1000

    const { error: dbError } = await supabase.from('gmail_connections').upsert(
      {
        user_id: user.id,
        email_address: profile.email || null,
        access_token: encrypt(tokens.access_token),
        refresh_token: encrypt(tokens.refresh_token),
        expiry_date: expiryDate,
        scope: tokens.scope,
      },
      { onConflict: 'user_id,email_address' },
    )

    if (dbError) {
      console.error('[gmail-callback] db error:', dbError)
      throw dbError
    }

    const grants = await getGrants(user.id)
    if (grants.size === 0 || grants.has('gmail.connect')) {
      await grant(user.id, DEFAULT_GRANTS.gmail)
    }

    const response = NextResponse.redirect(new URL('/settings?gmail=connected', req.url))
    response.cookies.delete('gmail_oauth_state')
    return response
  } catch (err) {
    console.error('[gmail-callback] error:', err)
    return NextResponse.redirect(new URL('/settings?gmail=error&reason=unknown', req.url))
  }
}