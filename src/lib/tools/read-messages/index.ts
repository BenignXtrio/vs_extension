import { z } from 'zod'
import { getEmails } from '@/lib/gmail-email-operations'
import { accessToken } from '../access-token'
import { defineTool } from '../types'

export const readMessages = defineTool({
  name: 'read_messages',
  description: 'Read the content of specific emails.',
  permissions: ['gmail.messages.read'],
  needsApproval: false,
  input: z.object({
    messageIds: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).max(25),
  }),
  run: async (userId, { messageIds }) =>
    getEmails(await accessToken(userId), messageIds, 'full'),
})
