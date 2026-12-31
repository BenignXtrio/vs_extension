import { createHash } from 'node:crypto'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { listMessages, getEmails } from '@/lib/gmail-email-operations'

export async function suggestSearches(
  userId: string,
  force: boolean,
): Promise<{ suggestions: unknown[] }> {
  const supabase = await createServerClient_()
  const token = await getValidAccessToken(userId, supabase)
  if (!token.ok) return { suggestions: [] }

  const cached = await supabase
    .from('gmail_suggestion_cache')
    .select('suggestions, generated_at')
    .eq('user_id', userId)
    .eq('scope_key', 'default')
    .maybeSingle()
  if (!force && cached.data?.generated_at) {
    const age = Date.now() - new Date(cached.data.generated_at).getTime()
    if (age >= 0 && age <= 4 * 60 * 60 * 1000 && Array.isArray(cached.data.suggestions)) {
      return { suggestions: cached.data.suggestions }
    }
  }

  const listed = await listMessages(token.accessToken, {
    q: 'in:inbox is:important',
    maxResults: 100,
  })
  const emails = await getEmails(
    token.accessToken,
    listed.messages.map((message) => message.id),
    'metadata',
  )
  if (emails.length === 0) return { suggestions: [] }

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0.6,
    max_tokens: 700,
    messages: [
      {
        role: 'system',
        content: 'Generate 8 to 15 standalone web-search queries inspired by the emails. Return strict JSON: {"suggestions": string[]}. Never mention email or inbox.',
      },
      {
        role: 'user',
        content: emails.map((email) =>
          `From: ${email.from} | Subject: ${email.subject} | Preview: ${(email.body || '').slice(0, 180)}`,
        ).join('\n'),
      },
    ],
  })

  let suggestions: unknown[] = []
  try {
    const raw = completion.choices[0]?.message?.content?.trim() || '{}'
    const parsed = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim()) as {
      suggestions?: unknown[]
    }
    suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : []
  } catch {
    suggestions = []
  }

  const normalized = suggestions
    .filter((value): value is string => typeof value === 'string')
    .map((query) => {
      const trimmed = query.trim()
      return {
        id: `suggestion-${createHash('sha256').update(trimmed).digest('hex').slice(0, 12)}`,
        query: trimmed,
        sourceSender: 'Inbox context',
        sourceDate: 'Recent email',
        sourceSubject: 'Recent email',
        summary: '',
      }
    })
    .filter((suggestion) => suggestion.query.length > 0)
    .slice(0, 20)

  await supabase.from('gmail_suggestion_cache').upsert({
    user_id: userId,
    scope_key: 'default',
    suggestions: normalized,
    inbox_fingerprint: normalized.length ? 'generated' : 'empty',
    generated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,scope_key' })

  return { suggestions: normalized }
}
