import { z } from 'zod'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { listChannels, listMessages } from '@/lib/slack-operations'
import { slackAccessToken } from '@/lib/slack/access-token'
import { defineTool } from '../types'

export const slackSuggestSearches = defineTool({
  name: 'slack_suggest_searches',
  description: 'Suggest web searches based on recent Slack messages.',
  permissions: ['slack.messages.read', 'slack.ai.process'],
  needsApproval: false,
  input: z.object({ force: z.boolean().default(false) }),
  run: async (userId, { force }) => {
    const supabase = await createServerClient_()
    if (!force) {
      const cached = await supabase
        .from('slack_suggestion_cache')
        .select('suggestions, generated_at')
        .eq('user_id', userId)
        .maybeSingle()
      if (
        cached.data?.generated_at &&
        Date.now() - new Date(cached.data.generated_at).getTime() <= 4 * 60 * 60 * 1000 &&
        Array.isArray(cached.data.suggestions)
      ) {
        return { suggestions: cached.data.suggestions }
      }
    }

    const token = await slackAccessToken(userId)
    const { channels } = await listChannels(token, {
      limit: 200,
      excludeArchived: true,
      includePrivate: true,
    })
    const messageSummaries: string[] = []
    for (const channel of channels.slice(0, 20)) {
      const history = await listMessages(token, channel.id, { limit: 5, inclusive: true })
      for (const message of history.messages.slice(0, 5)) {
        if (message.text?.trim()) {
          messageSummaries.push(
            `Channel: #${channel.name || 'general'} | Message: ${message.text.replace(/\s+/g, ' ').trim().slice(0, 220)}`,
          )
        }
      }
    }
    if (messageSummaries.length === 0) return { suggestions: [] }

    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.6,
      max_tokens: 700,
      messages: [
        {
          role: 'system',
          content: 'Generate 8 to 15 standalone web-search queries inspired by the Slack topics. Return strict JSON: {"suggestions": string[]}. Never mention Slack, channels or messages.',
        },
        { role: 'user', content: messageSummaries.slice(0, 80).join('\n') },
      ],
    })
    const raw = completion.choices[0]?.message?.content?.trim() || '{}'
    let suggestions: unknown[] = []
    try {
      const parsed = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim()) as { suggestions?: unknown[] }
      suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : []
    } catch {
      suggestions = []
    }
    const normalized = suggestions
      .filter((suggestion): suggestion is string => typeof suggestion === 'string')
      .map((query) => query.trim())
      .filter(Boolean)
      .slice(0, 20)
      .map((query) => ({ query }))

    await supabase.from('slack_suggestion_cache').upsert(
      {
        user_id: userId,
        suggestions: normalized,
        channels_fingerprint: 'generated',
        generated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
    return { suggestions: normalized }
  },
})
