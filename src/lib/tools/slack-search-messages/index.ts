import { z } from 'zod'
import { searchMessages } from '@/lib/slack-operations'
import { slackAccessToken } from '@/lib/slack/access-token'
import { defineTool } from '../types'

export const slackSearchMessages = defineTool({
  name: 'slack_search_messages',
  description: 'Search Slack messages.',
  permissions: ['slack.messages.read'],
  needsApproval: false,
  input: z.object({
    query: z.string().min(1).max(500),
    count: z.number().int().min(1).max(20).default(5),
  }),
  run: async (userId, { query, count }) =>
    searchMessages(await slackAccessToken(userId), query, count),
})
