import OpenAI from 'openai'

type SummaryEmail = {
  from: string
  subject: string
  date: string
  snippet?: string
}

function parseSender(from: string) {
  const match = from.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/)
  return match?.[1]?.replace(/^"|"$/g, '') || from || 'Unknown sender'
}

export async function summarizeEmails(
  emails: SummaryEmail[],
  timeZone: string,
): Promise<{ summaryText: string }> {
  if (emails.length === 0) return { summaryText: 'No emails found.' }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  const emailContext = emails.map((email, index) =>
    `${index + 1}. From: ${parseSender(email.from)}\nSubject: ${email.subject || '(No subject)'}\nDate: ${email.date}\nSnippet: ${email.snippet || ''}`,
  ).join('\n\n')

  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0.2,
    max_tokens: 1800,
    messages: [
      {
        role: 'system',
        content: [
          'Create a concise numbered digest of the provided emails.',
          `Convert every timestamp to the ${timeZone} timezone.`,
          `Start exactly with: Your ${emails.length} latest emails`,
          `Then add exactly: All times shown in ${timeZone}.`,
          'For each email, write the local time, the subject in bold quotes, then on the next line:',
          'From **Sender Name** — one sentence describing what the email is about.',
          'Return Markdown only. Do not invent details beyond the subject and snippet.',
        ].join('\n'),
      },
      { role: 'user', content: emailContext },
    ],
  })

  return {
    summaryText:
      completion.choices[0]?.message?.content?.trim() ||
      'No summary available.',
  }
}
