import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { ToolError } from '../tools/types'

export async function slackAccessToken(userId: string): Promise<string> {
  const supabase = await createServerClient_()
  const result = await getValidAccessToken(userId, supabase)
  if (!result.ok) throw new ToolError('Slack is not connected. Reconnect it in Settings.')
  return result.accessToken
}
