import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getMessage, getPermalink, listChannels } from '@/lib/slack-operations'
import { slackAccessToken } from '@/lib/slack/access-token'
import { ToolError, defineTool } from '../types'

export const slackGetMessage = defineTool({
  name: 'slack_get_message',
  description: 'Read one Slack message and permalink.',
  permissions: ['slack.messages.read'],
  needsApproval: false,
  input: z.object({
    channelId: z.string().regex(/^[CG][A-Z0-9]{7,14}$/),
    timestamp: z.string().regex(/^\d{10}\.\d{6}$/),
  }),
  run: async (userId, { channelId, timestamp }) => {
    const supabase = await createServerClient_()
    const { data, error } = await supabase
      .from('slack_connections')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new ToolError('Could not verify Slack connection', 500)
    if (!data) throw new ToolError('Slack connection not found', 404)
    const token = await slackAccessToken(userId)
    const { channels } = await listChannels(token, {
      limit: 200,
      excludeArchived: false,
      includePrivate: true,
    })
    if (!channels.some((channel) => channel.id === channelId)) {
      throw new ToolError('Slack channel not found in this connection', 404)
    }
    const message = await getMessage(token, channelId, timestamp)
    const permalink = await getPermalink(token, channelId, timestamp)
    return { ...message, permalink }
  },
})
