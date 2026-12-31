import { z } from 'zod'
import { listChannels, sendMessage } from '@/lib/slack-operations'
import { slackAccessToken } from '@/lib/slack/access-token'
import { ToolError, defineTool } from '../types'

export const slackSendMessage = defineTool({
  name: 'slack_send_message',
  description: 'Post a message to a Slack channel.',
  permissions: ['slack.messages.send'],
  needsApproval: true,
  input: z.object({
    channelId: z.string().regex(/^[A-Z0-9]{8,15}$/),
    text: z.string().min(1).max(4000),
  }),
  run: async (userId, { channelId, text }) => {
    const token = await slackAccessToken(userId)
    const { channels } = await listChannels(token, {
      limit: 200,
      excludeArchived: true,
      includePrivate: true,
    })
    if (!channels.some((channel) => channel.id === channelId)) {
      throw new ToolError('Slack channel not found in this connection', 404)
    }
    return sendMessage(token, channelId, text)
  },
})
