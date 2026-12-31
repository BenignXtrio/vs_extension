import { z } from 'zod'
import { summarizeEmails } from '@/lib/gmail/summarize'
import { defineTool } from '../types'

export const summarizeEmailsTool = defineTool({
  name: 'summarize_emails',
  description: 'Summarize a list of emails with AI.',
  permissions: ['gmail.messages.read', 'gmail.ai.process'],
  needsApproval: false,
  input: z.object({
    emails: z.array(z.object({
      from: z.string().max(300),
      subject: z.string().max(500),
      date: z.string().max(100),
      snippet: z.string().max(500).optional(),
    })).min(1).max(25),
    timeZone: z.string().regex(/^[\w/+-]{1,64}$/).default('UTC'),
  }),
  run: (_userId, input) => summarizeEmails(input.emails, input.timeZone),
})
