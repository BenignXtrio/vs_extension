import { redirect } from 'next/navigation'
import { createClient } from '../supabase/server'

export type AuthState =
  | { status: 'signed-out' }
  | { status: 'mfa-required' }
  | { status: 'ok'; userId: string; email: string }

export async function getAuthState(): Promise<AuthState> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { status: 'signed-out' }

  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) return { status: 'signed-out' }
  if (data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
    return { status: 'mfa-required' }
  }

  return { status: 'ok', userId: user.id, email: user.email ?? '' }
}

export async function requireUser() {
  const state = await getAuthState()
  if (state.status === 'signed-out') redirect('/auth/login')
  if (state.status === 'mfa-required') redirect('/auth/verify-2fa')
  return state
}
