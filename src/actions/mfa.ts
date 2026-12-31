'use server'

import { redirect } from 'next/navigation'
import { createBackupCodes, useBackupCode } from '@/lib/auth/backup-codes'
import { allowed, audit } from '@/lib/auth/guard'
import { safeNext } from '@/lib/auth/safe-next'
import { requireUser } from '@/lib/auth/session'
import { admin } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

const TOO_MANY = { error: 'Too many attempts. Please try again later.' }
const isCode = (code: string) => /^\d{6}$/.test(code)

export async function startTotp() {
  await requireUser()
  const supabase = await createClient()
  const factors = (await supabase.auth.mfa.listFactors()).data?.all ?? []
  for (const factor of factors.filter((item) => item.status === 'unverified')) {
    await supabase.auth.mfa.unenroll({ factorId: factor.id })
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' })
  if (error) return { error: 'Could not start setup.' }
  return {
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  }
}

export async function confirmTotp(factorId: string, code: string) {
  const user = await requireUser()
  if (!isCode(code) || !(await allowed('totp', user.userId))) {
    return { error: 'That code did not work.' }
  }
  const supabase = await createClient()
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
  await audit('mfa_enabled', error ? 'failure' : 'success', user.userId)
  if (error) return { error: 'That code did not work.' }
  return { backupCodes: await createBackupCodes(user.userId) }
}

export async function verifyTotp(code: string, next?: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  if (!(await allowed('totp', user.id)) || !isCode(code)) return TOO_MANY

  const factor = (await supabase.auth.mfa.listFactors()).data?.totp[0]
  if (!factor) return { error: 'That code did not work.' }
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code,
  })
  await audit('mfa_verify', error ? 'failure' : 'success', user.id)
  if (error) return { error: 'That code did not work.' }
  redirect(safeNext(next))
}

export async function recoverWithBackupCode(code: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  if (!(await allowed('backup_code', user.id, 5, 3600))) return TOO_MANY

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  const hasPassword = aal?.currentAuthenticationMethods.some((method) =>
    (typeof method === 'string' ? method : method.method) === 'password',
  )
  if (!hasPassword) return { error: 'Sign in with your password first.' }

  const ok = await useBackupCode(user.id, code)
  await audit('backup_code_used', ok ? 'success' : 'failure', user.id)
  if (!ok) return { error: 'That code did not work.' }

  const db = admin()
  const { data, error } = await db.auth.admin.mfa.listFactors({ userId: user.id })
  if (error) return { error: 'Recovery failed. Contact support.' }
  for (const factor of data.factors) {
    await db.auth.admin.mfa.deleteFactor({ userId: user.id, id: factor.id })
  }
  await db.from('mfa_backup_codes').delete().eq('user_id', user.id)
  await supabase.auth.signOut({ scope: 'global' })
  redirect('/auth/login?message=2fa-reset')
}

export async function disableTotp(code: string) {
  const user = await requireUser()
  if (!isCode(code) || !(await allowed('totp', user.userId))) {
    return { error: 'That code did not work.' }
  }
  const supabase = await createClient()
  const factor = (await supabase.auth.mfa.listFactors()).data?.totp[0]
  if (!factor) return { error: '2FA is not enabled.' }
  const verified = await supabase.auth.mfa.challengeAndVerify({
    factorId: factor.id,
    code,
  })
  if (verified.error) return { error: 'That code did not work.' }

  const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
  await audit('mfa_disabled', error ? 'failure' : 'success', user.userId)
  if (error) return { error: 'Could not disable 2FA.' }
  await admin().from('mfa_backup_codes').delete().eq('user_id', user.userId)
  return { disabled: true }
}

export async function newBackupCodes() {
  const user = await requireUser()
  const supabase = await createClient()
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (data?.currentLevel !== 'aal2') return { error: 'Turn on 2FA first.' }
  await audit('backup_codes_regenerated', 'success', user.userId)
  return { backupCodes: await createBackupCodes(user.userId) }
}
