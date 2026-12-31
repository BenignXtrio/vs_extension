import { createServerClient_ } from '@/app/lib/supabase-server'
import { isPermission, type Permission } from './catalog'

export async function getGrants(userId: string): Promise<Set<Permission>> {
  const supabase = await createServerClient_()
  const { data, error } = await supabase
    .from('tool_permissions')
    .select('permission')
    .eq('user_id', userId)

  if (error) throw error
  return new Set((data ?? []).map((row) => row.permission).filter(isPermission))
}

export async function grant(
  userId: string,
  permissions: Permission[],
): Promise<void> {
  if (!permissions.length) return
  const supabase = await createServerClient_()
  const { error } = await supabase
    .from('tool_permissions')
    .upsert(
      permissions.map((permission) => ({ user_id: userId, permission })),
      { onConflict: 'user_id,permission', ignoreDuplicates: true },
    )
  if (error) throw error
}

export async function revoke(userId: string, permission: Permission): Promise<void> {
  const supabase = await createServerClient_()
  const { error } = await supabase
    .from('tool_permissions')
    .delete()
    .eq('user_id', userId)
    .eq('permission', permission)
  if (error) throw error
}

export async function consumeApproval(id: string, expiresAt: Date): Promise<boolean> {
  const supabase = await createServerClient_()
  const { data, error } = await supabase
    .from('used_approvals')
    .insert({ id, expires_at: expiresAt.toISOString() })
    .select('id')
  if (error) {
    if ('code' in error && error.code === '23505') return false
    throw error
  }
  return (data?.length ?? 0) === 1
}
