import { z } from 'zod'
import { sendEmail } from '@/lib/gmail-email-operations'
import { accessToken } from '../access-token'
import { defineTool } from '../types'

const oneLine = /^[^\r\n]*$/

export const sendEmailTool = defineTool({
  name: 'send_email',
  description: 'Send an email from the connected account.',
  permissions: ['gmail.messages.send'],
  needsApproval: true,
  input: z.object({
    to: z.string().email().max(254),
    subject: z.string().min(1).max(300).regex(oneLine),
    body: z.string().min(1).max(20_000),
  }),
  run: async (userId, message) =>
    sendEmail(await accessToken(userId), message),
})
