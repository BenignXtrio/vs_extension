import { z } from 'zod'
import { listLabels } from '@/lib/gmail-email-operations'
import { accessToken } from '../access-token'
import { defineTool } from '../types'

export const listGmailLabels = defineTool({
  name: 'list_labels',
  description: "List the user's own Gmail labels.",
  permissions: ['gmail.labels.read'],
  needsApproval: false,
  input: z.object({}),
  run: async (userId) =>
    (await listLabels(await accessToken(userId)))
      .filter((label) => label.type === 'user')
      .map(({ id, name }) => ({ id, name })),
})
