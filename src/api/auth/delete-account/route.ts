import { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  json,
  readBody,
  recentlySignedIn,
  signedIn,
  tooMany,
} from '@/lib/auth/api'
import { allowed, audit } from '@/lib/auth/guard'
import { admin } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export async function DELETE(request: NextRequest) {
  const body = await readBody(
    request,
    z.object({ confirm: z.literal('DELETE') }),
  )
  if ('response' in body) return body.response

  const auth = await signedIn()
  if ('response' in auth) return auth.response
  if (!(await allowed('delete_account', auth.user.userId, 3))) return tooMany()

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (
    !user ||
    !recentlySignedIn(user.last_sign_in_at)
  ) {
    return json(
      {
        error: 'Sign in again to delete your account.',
        reauthRequired: true,
      },
      403,
    )
  }

  const db = admin()
  for (const table of [
    'gmail_connections',
    'slack_connections',
    'github_installations',
  ]) {
    const { error } = await db
      .from(table)
      .delete()
      .eq('user_id', user.id)
    if (error) {
      await audit('account_deleted', 'failure', user.id)
      return json({ error: 'Could not remove connector data.' }, 500)
    }
  }

  const { error } = await db.auth.admin.deleteUser(user.id)
  await audit('account_deleted', error ? 'failure' : 'success', user.id)
  if (error) return json({ error: 'Could not delete the account.' }, 500)

  await supabase.auth.signOut({ scope: 'local' })
  return json({ success: true })
}
