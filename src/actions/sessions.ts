'use server'

import { redirect } from 'next/navigation'
import { audit } from '@/lib/auth/guard'
import { requireUser } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'

export async function listDevices() {
  await requireUser()
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  const { data, error } = await supabase.rpc('list_my_sessions')
  if (error) return []

  const current = claims?.claims.session_id
  return (
    data as {
      id: string
      created_at: string
      last_used: string
      user_agent: string | null
      ip: string | null
    }[]
  ).map((session) => ({
    ...session,
    current: session.id === current,
  }))
}

export async function revokeDevice(id: string) {
  const user = await requireUser()
  const supabase = await createClient()
  const { data } = await supabase.rpc('revoke_my_session', {
    p_session_id: id,
  })
  await audit('session_revoked', data ? 'success' : 'failure', user.userId)
}

export async function signOut(scope: 'local' | 'others' | 'global') {
  const user = await requireUser()
  if (!['local', 'others', 'global'].includes(scope)) return
  const supabase = await createClient()
  await supabase.auth.signOut({ scope })
  await audit(`signout_${scope}`, 'success', user.userId)
  if (scope !== 'others') redirect('/auth/login')
}
