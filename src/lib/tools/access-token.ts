import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { ToolError } from './types'

export async function accessToken(userId: string): Promise<string> {
  const supabase = await createServerClient_()
  const result = await getValidAccessToken(userId, supabase)
  if (!result.ok) {
    throw new ToolError('Gmail is not connected. Reconnect it in Settings.')
  }
  return result.accessToken
}
