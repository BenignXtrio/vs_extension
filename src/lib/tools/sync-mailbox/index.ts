import { z } from 'zod'
import { getGmailConnection } from '@/lib/gmail/client'
import { syncGmailConnection } from '@/lib/gmail/sync'
import { defineTool, ToolError } from '../types'

export const syncMailbox = defineTool({
  name: 'sync_mailbox',
  description: 'Sync one connected Gmail account.',
  permissions: ['gmail.mailbox.sync'],
  needsApproval: false,
  input: z.object({ connectionId: z.string().uuid() }),
  run: async (userId, { connectionId }) => {
    const connection = await getGmailConnection(userId, connectionId)
    if (!connection) throw new ToolError('Connection not found', 404)
    return syncGmailConnection(connection)
  },
})
