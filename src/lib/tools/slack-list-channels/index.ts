import { z } from 'zod'
import { listChannels } from '@/lib/slack-operations'
import { slackAccessToken } from '@/lib/slack/access-token'
import { defineTool } from '../types'

export const slackListChannels = defineTool({
  name: 'slack_list_channels',
  description: 'List channels in the signed-in user Slack workspace.',
  permissions: ['slack.channels.read'],
  needsApproval: false,
  input: z.object({ limit: z.number().int().min(1).max(200).default(100) }),
  run: async (userId, { limit }) =>
    listChannels(await slackAccessToken(userId), { limit, excludeArchived: true, includePrivate: true }),
})
