import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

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

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['gmail.messages.read', 'gmail.ai.process'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const payload = await req.json().catch(() => ({}))
  const emails: SummaryEmail[] = Array.isArray(payload?.emails) ? payload.emails : []
  const timeZone = typeof payload?.timeZone === 'string' && payload.timeZone ? payload.timeZone : 'UTC'
  const timeZoneLabel = typeof payload?.timeZoneLabel === 'string' && payload.timeZoneLabel ? payload.timeZoneLabel : timeZone
  const localDate = typeof payload?.localDate === 'string' && payload.localDate ? payload.localDate : new Date().toLocaleDateString('en-US')

  if (emails.length === 0) {
    return NextResponse.json({ summaryText: 'No emails found.' })
  }

  try {
    const emailContext = emails.map((email, index) => (
      `${index + 1}. From: ${parseSender(email.from)}\nSubject: ${email.subject || '(No subject)'}\nDate: ${email.date}\nSnippet: ${email.snippet || ''}`
    )).join('\n\n')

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
            `Then add exactly: All times shown in ${timeZoneLabel}, ${localDate}.`,
            'For each email, write the local time, the subject in bold quotes, then on the next line:',
            'From **Sender Name** — one sentence describing what the email is about.',
            'Return Markdown only. Do not invent details beyond the subject and snippet.',
          ].join('\n'),
        },
        { role: 'user', content: emailContext },
      ],
    })

    return NextResponse.json({
      summaryText: completion.choices[0]?.message?.content?.trim() || 'No summary available.',
    })
  } catch (error) {
    console.error('[gmail-summary] OpenAI call failed:', error)
    return NextResponse.json({ error: 'Unable to create an email summary.' }, { status: 502 })
  }
}
