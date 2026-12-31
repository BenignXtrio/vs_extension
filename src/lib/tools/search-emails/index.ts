import { z } from 'zod'
import { listMessages } from '@/lib/gmail-email-operations'
import { accessToken } from '../access-token'
import { defineTool } from '../types'

export const searchEmails = defineTool({
  name: 'search_emails',
  description: 'Find message IDs matching a Gmail search query.',
  permissions: ['gmail.messages.search'],
  needsApproval: false,
  input: z.object({
    query: z.string().max(500),
    limit: z.number().int().min(1).max(25).default(10),
  }),
  run: async (userId, { query, limit }) =>
    listMessages(await accessToken(userId), { q: query, maxResults: limit }),
})
