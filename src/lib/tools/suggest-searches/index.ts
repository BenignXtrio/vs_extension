import { z } from 'zod'
import { suggestSearches } from '@/lib/gmail/suggest'
import { defineTool } from '../types'

export const suggestSearchesTool = defineTool({
  name: 'suggest_searches',
  description: 'Suggest web searches based on recent important emails.',
  permissions: ['gmail.messages.read', 'gmail.ai.process'],
  needsApproval: false,
  input: z.object({ force: z.boolean().default(false) }),
  run: (userId, { force }) => suggestSearches(userId, force),
})
