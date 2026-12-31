import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import { listChannels, listMessages } from '@/lib/slack-operations'
import { logServerError } from '@/lib/safe-error'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
const CACHE_TTL_HOURS = 4
const CACHE_TTL_MS = CACHE_TTL_HOURS * 60 * 60 * 1000
const TOP_CHANNELS_COUNT = 20
const MESSAGES_PER_CHANNEL = 5

type SlackSuggestion = {
  id: string
  query: string
  sourceChannel: string
  sourceUser: string
  sourceTimestamp: string
  summary: string
}

function computeChannelsFingerprint(channelIds: string[]): string {
  const normalized = Array.from(
    new Set(channelIds.map((id) => String(id).trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b))

  if (normalized.length === 0) return 'empty'

  return createHash('sha256').update(normalized.join('|')).digest('hex').slice(0, 32)
}

function normalizeSlackSuggestion(raw: unknown, fallback?: { channel?: string; user?: string; timestamp?: string; summary?: string }): SlackSuggestion | null {
  if (typeof raw === 'string') {
    const query = raw.trim()
    if (!query) return null
    return {
      id: `fallback-${createHash('sha256').update(query).digest('hex').slice(0, 12)}`,
      query,
      sourceChannel: fallback?.channel || 'general',
      sourceUser: fallback?.user || 'team',
      sourceTimestamp: fallback?.timestamp || new Date().toISOString(),
      summary: fallback?.summary || '',
    }
  }

  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const query = typeof record.query === 'string' ? record.query.trim() : ''
    if (!query) return null

    return {
      id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `slack-suggestion-${createHash('sha256').update(query).digest('hex').slice(0, 12)}`,
      query,
      sourceChannel: typeof record.sourceChannel === 'string' && record.sourceChannel.trim() ? record.sourceChannel.trim() : fallback?.channel || 'general',
      sourceUser: typeof record.sourceUser === 'string' && record.sourceUser.trim() ? record.sourceUser.trim() : fallback?.user || 'team',
      sourceTimestamp: typeof record.sourceTimestamp === 'string' && record.sourceTimestamp.trim() ? record.sourceTimestamp.trim() : fallback?.timestamp || new Date().toISOString(),
      summary: typeof record.summary === 'string' ? record.summary.trim() : fallback?.summary || '',
    }
  }

  return null
}

function buildFallbackSuggestions(messages: Array<{ channel: string; user: string; summary: string; timestamp: string }>): SlackSuggestion[] {
  const candidates = messages
    .map((message) => {
      const text = `${message.summary || ''}`.replace(/\s+/g, ' ').trim()
      if (!text || text.length < 12) return null

      const cleaned = text
        .replace(/https?:\/\/[^\s]+/g, '')
        .replace(/<@[A-Z0-9]+>/g, '')
        .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '$1')
        .replace(/\b(?:thanks|thank you|hey|hi|hello|team|channel|just|please|can|could|would|need|looking|want|working|trying|tell|share)\b/gi, ' ')
        .replace(/[^\w\s&/\-:.,+()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

      if (!cleaned || cleaned.length < 12) return null

      const query = cleaned
        .split(/\s+/)
        .slice(0, 12)
        .join(' ')
        .trim()

      if (!query || query.length < 12) return null

      return {
        id: `fallback-${createHash('sha256').update(`${message.channel}|${message.user}|${query}`).digest('hex').slice(0, 12)}`,
        query,
        sourceChannel: message.channel,
        sourceUser: message.user,
        sourceTimestamp: message.timestamp,
        summary: text.slice(0, 180),
      }
    })
    .filter((value): value is SlackSuggestion => value !== null)

  const deduped = new Map<string, SlackSuggestion>()
  for (const suggestion of candidates) {
    const key = suggestion.query.toLowerCase()
    if (!deduped.has(key)) deduped.set(key, suggestion)
  }

  const finalSuggestions = [...deduped.values()].slice(0, 12)
  if (finalSuggestions.length > 0) return finalSuggestions

  return [
    {
      id: 'fallback-project-management',
      query: 'project management software',
      sourceChannel: 'general',
      sourceUser: 'team',
      sourceTimestamp: new Date().toISOString(),
      summary: 'Productivity and workflow research',
    },
    {
      id: 'fallback-workflow-automation',
      query: 'workflow automation tools',
      sourceChannel: 'general',
      sourceUser: 'team',
      sourceTimestamp: new Date().toISOString(),
      summary: 'Automation and operational efficiency research',
    },
    {
      id: 'fallback-team-collaboration',
      query: 'team communication best practices',
      sourceChannel: 'general',
      sourceUser: 'team',
      sourceTimestamp: new Date().toISOString(),
      summary: 'Collaboration and communication process ideas',
    },
  ]
}

function inferFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error'
  const lower = message.toLowerCase()

  if (/429|rate limit|rate_limit|too many requests/.test(lower)) return 'slack_rate_limited'
  if (/unauthorized|token expired|invalid_grant|invalid_auth|not_authed/.test(lower)) return 'slack_auth_failed'
  if (/missing_scope|scope/.test(lower)) return 'slack_scope_missing'
  if (/openai|api key|chat.completions|response status 429|status 429/.test(lower)) return 'openai_failed'
  if (/json/.test(lower)) return 'invalid_response'
  return 'unexpected_error'
}

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const missing = await missingPermissions(user.id, ['slack.messages.read', 'slack.ai.process'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const body = await req.json().catch(() => ({ force: false }))
  const force = Boolean(body?.force)

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) {
    return NextResponse.json(
      {
        error:
          tokenResult.reason === 'not_connected'
            ? 'Slack not connected'
            : 'Slack not connected',
        reason: tokenResult.reason,
      },
      { status: 409 },
    )
  }

  const accessToken = tokenResult.accessToken
  const scope = tokenResult.connection.scope || ''
  const hasAnyHistoryScope = ['channels:history', 'groups:history', 'im:history', 'mpim:history'].some((requiredScope) =>
    scope.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean).includes(requiredScope),
  )

  if (!hasAnyHistoryScope) {
    return NextResponse.json({
      error: 'Slack connection is missing message history access. Please reconnect Slack in Settings.',
      reason: 'slack_scope_missing',
    }, { status: 409 })
  }

  try {
    const { data: cachedRow, error: cacheError } = await supabase
      .from('slack_suggestion_cache')
      .select('suggestions, channels_fingerprint, generated_at')
      .eq('user_id', user.id)
      .maybeSingle()

    if (cacheError) {
      console.warn('[slack-suggestions] cache lookup failed:', cacheError)
    }

    if (!force && cachedRow?.generated_at) {
      const generatedAtMs = new Date(cachedRow.generated_at).getTime()
      const isFresh = !Number.isNaN(generatedAtMs) && Date.now() - generatedAtMs <= CACHE_TTL_MS

      if (isFresh) {
        const cachedSuggestions = Array.isArray(cachedRow.suggestions)
          ? cachedRow.suggestions
              .map((suggestion) => normalizeSlackSuggestion(suggestion))
              .filter((suggestion): suggestion is SlackSuggestion => suggestion !== null)
          : []

        if (cachedSuggestions.length > 0) {
          return NextResponse.json({ suggestions: cachedSuggestions })
        }
      }
    }

    const { channels } = await listChannels(accessToken, { limit: 200, excludeArchived: true, includePrivate: true })
    const channelsToInspect = channels.filter((channel) => channel.name && !channel.is_archived).slice(0, TOP_CHANNELS_COUNT)

    if (channelsToInspect.length === 0) {
      const fingerprint = computeChannelsFingerprint([])
      await supabase.from('slack_suggestion_cache').upsert(
        {
          user_id: user.id,
          suggestions: [],
          channels_fingerprint: fingerprint,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      )
      return NextResponse.json({ suggestions: [] })
    }

    const messageSummaries: Array<{ channel: string; user: string; summary: string; timestamp: string }> = []
    for (const channel of channelsToInspect) {
      const history = await listMessages(accessToken, channel.id, { limit: MESSAGES_PER_CHANNEL, inclusive: true })
      const recentMessages = history.messages.slice(0, MESSAGES_PER_CHANNEL)

      for (const message of recentMessages) {
        const text = message.text?.replace(/\s+/g, ' ').trim() || ''
        if (!text) continue

        const safeChannel = channel.name || 'general'
        const userName = message.username || message.user || 'team'
        const timestamp = message.ts || new Date().toISOString()
        const summary = text.slice(0, 220)

        messageSummaries.push({
          channel: safeChannel,
          user: userName,
          summary,
          timestamp,
        })
      }
    }

    const fingerprint = computeChannelsFingerprint(channelsToInspect.map((channel) => channel.id))

    if (!force && cachedRow?.channels_fingerprint && cachedRow.channels_fingerprint === fingerprint) {
      const cachedSuggestions = Array.isArray(cachedRow.suggestions)
        ? cachedRow.suggestions
            .map((suggestion) => normalizeSlackSuggestion(suggestion))
            .filter((suggestion): suggestion is SlackSuggestion => suggestion !== null)
        : []

      if (cachedSuggestions.length > 0) {
        const { error: touchError } = await supabase
          .from('slack_suggestion_cache')
          .update({ generated_at: new Date().toISOString() })
          .eq('user_id', user.id)

        if (touchError) {
          console.warn('[slack-suggestions] cache touch failed:', touchError)
        }

        return NextResponse.json({ suggestions: cachedSuggestions })
      }
    }

    if (messageSummaries.length === 0) {
      await supabase.from('slack_suggestion_cache').upsert(
        {
          user_id: user.id,
          suggestions: [],
          channels_fingerprint: fingerprint,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      )
      return NextResponse.json({ suggestions: [] })
    }

    const summariesText = messageSummaries
      .slice(0, 80)
      .map((entry, index) => `[${index + 1}] Channel: #${entry.channel} | User: ${entry.user} | Message: ${entry.summary}`)
      .join('\n')

    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.6,
      max_tokens: 700,
      messages: [
        {
          role: 'system',
          content:
            'Below are recent Slack messages from a user\'s channels. Your job is to infer topics they might want to research on Google or the web, not Slack-specific actions or channel lookups. Generate 8 to 15 short, well-formed, genuinely web-searchable queries inspired by the message topics.\n\n' +
            'GOOD examples: "kubernetes deployment patterns", "customer onboarding workflow automation", "best project management software for startups", "how OAuth refresh tokens work".\n\n' +
            'BAD examples: "show me messages in #engineering", "search Slack for deployment", "latest channel posts".\n\n' +
            'Every suggestion must stand alone as a Google-style query. Use the channel message topics as inspiration, never as the subject of the query itself. Return STRICT JSON only, no markdown, no preamble: {"suggestions": string[]}. Each suggestion max ~14 words. If the messages do not contain enough concrete topics, return fewer suggestions rather than inventing generic ones.',
        },
        { role: 'user', content: summariesText },
      ],
    })

    const raw = completion.choices[0]?.message?.content?.trim() || '{}'

    let suggestions: SlackSuggestion[] = []
    try {
      const cleaned = raw.replace(/^```json\s*|```$/g, '').trim()
      const parsed = JSON.parse(cleaned)
      if (Array.isArray(parsed?.suggestions)) {
        suggestions = parsed.suggestions
          .map((suggestion: unknown, index: number) => {
            const fallback = messageSummaries[index % messageSummaries.length]
            return normalizeSlackSuggestion(suggestion, fallback)
          })
          .filter((suggestion: SlackSuggestion | null): suggestion is SlackSuggestion => suggestion !== null)
          .slice(0, 20)
      }
    } catch (error) {
      logServerError('slack-suggestions.parse-openai', error)
    }

    if (suggestions.length === 0) {
      suggestions = buildFallbackSuggestions(messageSummaries)
    }

    const sanitizedSuggestions = suggestions
      .filter((suggestion) => typeof suggestion.query === 'string' && suggestion.query.trim().length > 0)
      .slice(0, 20)

    const { error: cacheWriteError } = await supabase
      .from('slack_suggestion_cache')
      .upsert(
        {
          user_id: user.id,
          suggestions: sanitizedSuggestions,
          channels_fingerprint: fingerprint,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      )

    if (cacheWriteError) {
      console.error('[slack-suggestions] cache write failed:', {
        userId: user.id,
        cacheWriteError,
      })
    }

    return NextResponse.json({ suggestions: sanitizedSuggestions, error: false, reason: null })
  } catch (error) {
    const reason = inferFailureReason(error)
    console.error('[slack-suggestions] error:', {
      reason,
      error,
      userId: user.id,
    })
    return NextResponse.json({ suggestions: [], error: true, reason })
  }
}
