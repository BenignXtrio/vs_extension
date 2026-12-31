import { z } from 'zod'
import { trashEmails } from '@/lib/gmail-email-operations'
import { accessToken } from '../access-token'
import { defineTool } from '../types'

export const trashEmailsTool = defineTool({
  name: 'trash_emails',
  description: 'Move emails to Trash.',
  permissions: ['gmail.messages.trash'],
  needsApproval: true,
  input: z.object({
    messageIds: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).max(50),
  }),
  run: async (userId, { messageIds }) => {
    await trashEmails(await accessToken(userId), messageIds)
    return { count: messageIds.length }
  },
})
