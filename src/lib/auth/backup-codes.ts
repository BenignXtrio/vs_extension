import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { admin } from '../supabase/admin'

const hash = (code: string) =>
  createHash('sha256')
    .update(code.toLowerCase().replace(/[^a-f0-9]/g, ''))
    .digest('hex')

export async function createBackupCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: 10 }, () =>
    randomBytes(10).toString('hex').match(/.{5}/g)!.join('-'),
  )
  const db = admin()
  const removed = await db.from('mfa_backup_codes').delete().eq('user_id', userId)
  if (removed.error) throw new Error('Could not replace backup codes')
  const added = await db
    .from('mfa_backup_codes')
    .insert(codes.map((code) => ({ user_id: userId, code_hash: hash(code) })))
  if (added.error) throw new Error('Could not save backup codes')
  return codes
}

export async function useBackupCode(userId: string, code: string): Promise<boolean> {
  const { data, error } = await admin()
    .from('mfa_backup_codes')
    .delete()
    .eq('user_id', userId)
    .eq('code_hash', hash(code))
    .select('user_id')
  return !error && data.length === 1
}
