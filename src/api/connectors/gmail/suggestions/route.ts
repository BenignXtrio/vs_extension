import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { listMessages, getEmails } from '@/lib/gmail-email-operations'
import { composeSearch, resolveScopes, ScopeError, type ResolvedScopes } from '@/lib/gmail-scoped-tools'
import { logServerError } from '@/lib/safe-error'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
const TOP_IMPORTANT_COUNT = 100
const MIN_IMPORTANT_TO_SKIP_FALLBACK = 3
const CACHE_TTL_HOURS = 4
const CACHE_TTL_MS = CACHE_TTL_HOURS * 60 * 60 * 1000

function inferFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error'
  const lower = message.toLowerCase()

  if (/429|rate limit|rate_limit|too many requests/.test(lower)) return 'gmail_rate_limited'
  if (/unauthorized|token expired|invalid_grant/.test(lower)) return 'gmail_auth_failed'
  if (/insufficient.*scope|permission_denied/.test(lower)) return 'gmail_scope_missing'
  if (/openai|api key|chat.completions|response status 429|status 429/.test(lower)) return 'openai_failed'
  if (/json/.test(lower)) return 'invalid_response'
  return 'unexpected_error'
}

export function computeInboxFingerprint(messageIds: string[]): string {
  const normalized = Array.from(
    new Set(messageIds.map((id) => String(id).trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b))

  if (normalized.length === 0) {
    return 'empty'
  }

  const oldest = normalized[0]
  const newest = normalized[normalized.length - 1]
  const base = `${normalized.length}|${oldest}|${newest}`

  return createHash('sha256').update(base).digest('hex').slice(0, 32)
}

function buildFallbackSuggestions(emails: Array<{ subject: string; from: string; body: string }>): string[] {
  const topicCandidates = emails
    .map((email) => {
      const rawText = `${email.subject || ''} ${email.body || ''}`.replace(/\s+/g, ' ').trim()
      if (!rawText) return ''

      const cleaned = rawText
        .replace(/^(re|fw|fwd)\s*:\s*/i, '')
        .replace(/https?:\/\/[^\s]+/g, '')
        .replace(/\b(?:from|subject|hello|hi|thanks|thank you|meeting|follow up|update|team|please|can|would|could|just|need|looking|send)\b/gi, '')
        .replace(/[^\w\s&/\-:.,+()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

      if (!cleaned || cleaned.length < 8) return ''
      return cleaned
    })
    .filter(Boolean)

  const deduped = new Set<string>()
  const suggestions: string[] = []

  for (const candidate of topicCandidates) {
    const phrase = candidate
      .split(/\s+/)
      .slice(0, 12)
      .join(' ')
      .trim()

    if (!phrase || phrase.length < 8 || deduped.has(phrase)) continue

    deduped.add(phrase)
    suggestions.push(phrase)
    if (suggestions.length >= 20) break
  }

  if (suggestions.length === 0) {
    return ['project management software', 'workflow automation tools', 'team communication best practices']
  }

  return suggestions.map((item) => item.replace(/\s+/g, ' ').trim())
}

type GmailSuggestion = {
  id: string
  query: string
  sourceSender: string
  sourceDate: string
  sourceSubject: string
  summary: string
}

function normalizeGmailSuggestion(raw: unknown, fallbackEmail?: { from?: string; subject?: string; date?: string; body?: string }): GmailSuggestion | null {
  if (typeof raw === 'string') {
    const query = raw.trim()
    if (!query) return null
    return {
      id: `fallback-${createHash('sha256').update(query).digest('hex').slice(0, 12)}`,
      query,
      sourceSender: fallbackEmail?.from || 'Inbox context',
      sourceDate: fallbackEmail?.date || 'Recent email',
      sourceSubject: fallbackEmail?.subject || 'Recent email',
      summary: fallbackEmail?.body ? fallbackEmail.body.replace(/\s+/g, ' ').trim().slice(0, 180) : '',
    }
  }

  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const query = typeof record.query === 'string' ? record.query.trim() : typeof record.value === 'string' ? record.value.trim() : ''
    if (!query) return null

    return {
      id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `suggestion-${createHash('sha256').update(query).digest('hex').slice(0, 12)}`,
      query,
      sourceSender: typeof record.sourceSender === 'string' && record.sourceSender.trim() ? record.sourceSender.trim() : fallbackEmail?.from || 'Inbox context',
      sourceDate: typeof record.sourceDate === 'string' && record.sourceDate.trim() ? record.sourceDate.trim() : fallbackEmail?.date || 'Recent email',
      sourceSubject: typeof record.sourceSubject === 'string' && record.sourceSubject.trim() ? record.sourceSubject.trim() : fallbackEmail?.subject || 'Recent email',
      summary: typeof record.summary === 'string' ? record.summary.trim() : fallbackEmail?.body ? fallbackEmail.body.replace(/\s+/g, ' ').trim().slice(0, 180) : '',
    }
  }

  return null
}

function hasStructuredSuggestionMetadata(value: unknown): value is Record<string, unknown> {
  const record = value as Record<string, unknown> | null
  return Boolean(
    record &&
      typeof record === 'object' &&
      typeof record.query === 'string' &&
      typeof record.sourceSender === 'string' &&
      record.sourceSender.trim() !== 'Inbox context' &&
      typeof record.sourceDate === 'string' &&
      record.sourceDate.trim() !== 'Recent email',
  )
}

function buildStructuredSuggestions(emails: Array<{ subject: string; from: string; body: string; date?: string }>): GmailSuggestion[] {
  const candidateSuggestions = emails
    .map((email) => {
      const rawText = `${email.subject || ''} ${email.body || ''}`.replace(/\s+/g, ' ').trim()
      if (!rawText) return null

      const cleaned = rawText
        .replace(/^(re|fw|fwd)\s*:\s*/i, '')
        .replace(/https?:\/\/[^\s]+/g, '')
        .replace(/\b(?:from|subject|hello|hi|thanks|thank you|meeting|follow up|update|team|please|can|would|could|just|need|looking|send)\b/gi, '')
        .replace(/[^\w\s&/\-:.,+()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

      if (!cleaned || cleaned.length < 8) return null

      const query = cleaned
        .split(/\s+/)
        .slice(0, 12)
        .join(' ')
        .trim()

      if (!query || query.length < 8) return null

      return {
        id: `fallback-${createHash('sha256').update(`${email.from}|${email.subject}|${query}`).digest('hex').slice(0, 12)}`,
        query,
        sourceSender: email.from || 'Inbox context',
        sourceDate: email.date || 'Recent email',
        sourceSubject: email.subject || 'Recent email',
        summary: (email.body || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      }
    })
    .filter((value): value is GmailSuggestion => Boolean(value))

  const deduped = new Map<string, GmailSuggestion>()
  for (const suggestion of candidateSuggestions) {
    const key = suggestion.query.toLowerCase()
    if (!deduped.has(key)) deduped.set(key, suggestion)
  }

  const finalSuggestions = [...deduped.values()].slice(0, 12)
  if (finalSuggestions.length > 0) return finalSuggestions

  return [
    {
      id: 'fallback-project-management',
      query: 'project management software',
      sourceSender: 'Inbox context',
      sourceDate: 'Recent email',
      sourceSubject: 'General workflow',
      summary: 'Productivity and system workflow research',
    },
    {
      id: 'fallback-workflow-automation',
      query: 'workflow automation tools',
      sourceSender: 'Inbox context',
      sourceDate: 'Recent email',
      sourceSubject: 'General workflow',
      summary: 'Automation and operational efficiency research',
    },
    {
      id: 'fallback-communication-best-practices',
      query: 'team communication best practices',
      sourceSender: 'Inbox context',
      sourceDate: 'Recent email',
      sourceSubject: 'General workflow',
      summary: 'Collaboration and communication process ideas',
    },
  ]
}

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const missing = await missingPermissions(user.id, ['gmail.messages.read', 'gmail.ai.process'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const body = await req.json().catch(() => ({ force: false }))
  const force = Boolean(body?.force)
  let resolved: ResolvedScopes | null = null
  try {
    resolved = resolveScopes(body?.scopes)
  } catch (error) {
    if (error instanceof ScopeError) return NextResponse.json({ suggestions: [], error: true, reason: 'invalid_scope' }, { status: error.status })
    throw error
  }
  const scopeKey = resolved?.key ?? 'default'
  if (resolved && !resolved.suggestionsAllowed) {
    return NextResponse.json({ suggestions: [], error: false, reason: 'scope_not_supported' })
  }

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) {
    return NextResponse.json(
      {
        error:
          tokenResult.reason === 'reauth_required'
            ? 'Your Gmail connection has expired. Please reconnect in Settings.'
            : 'Gmail not connected',
        reason: tokenResult.reason,
      },
      { status: 409 },
    )
  }

  try {
    const { data: cachedRow, error: cacheError } = await supabase
      .from('gmail_suggestion_cache')
      .select('suggestions, inbox_fingerprint, generated_at')
      .eq('user_id', user.id)
      .eq('scope_key', scopeKey)
      .maybeSingle()

    if (cacheError) {
      console.warn('[gmail-suggestions] cache lookup failed:', cacheError)
    }

    if (!force && cachedRow?.generated_at) {
      const generatedAtMs = new Date(cachedRow.generated_at).getTime()
      const isFresh = !Number.isNaN(generatedAtMs) && Date.now() - generatedAtMs <= CACHE_TTL_MS

      if (isFresh) {
        const cachedSuggestions = Array.isArray(cachedRow.suggestions)
          ? cachedRow.suggestions.every(hasStructuredSuggestionMetadata)
            ? cachedRow.suggestions
                .map((suggestion) => normalizeGmailSuggestion(suggestion))
                .filter((suggestion): suggestion is GmailSuggestion => suggestion !== null)
            : []
          : []

        if (cachedSuggestions.length > 0) {
          return NextResponse.json({ suggestions: cachedSuggestions })
        }
      }
    }

    let listResult
    if (resolved) {
      const search = composeSearch(resolved, '')
      listResult = await listMessages(tokenResult.accessToken, { ...search, maxResults: TOP_IMPORTANT_COUNT })
    } else {
      listResult = await listMessages(tokenResult.accessToken, { q: 'in:inbox is:important', maxResults: TOP_IMPORTANT_COUNT })
      if (listResult.messages.length < MIN_IMPORTANT_TO_SKIP_FALLBACK) {
        listResult = await listMessages(tokenResult.accessToken, { q: 'in:inbox', maxResults: TOP_IMPORTANT_COUNT })
      }
    }

    const messageIds = listResult.messages.map((message) => message.id)
    const inboxFingerprint = computeInboxFingerprint(messageIds)

    if (!force && cachedRow?.inbox_fingerprint && cachedRow.inbox_fingerprint === inboxFingerprint) {
      const cachedSuggestions = Array.isArray(cachedRow.suggestions)
        ? cachedRow.suggestions.every(hasStructuredSuggestionMetadata)
          ? cachedRow.suggestions
              .map((suggestion) => normalizeGmailSuggestion(suggestion))
              .filter((suggestion): suggestion is GmailSuggestion => suggestion !== null)
          : []
        : []

      if (cachedSuggestions.length > 0) {
        const { error: touchError } = await supabase
          .from('gmail_suggestion_cache')
          .update({ generated_at: new Date().toISOString() })
          .eq('user_id', user.id)
          .eq('scope_key', scopeKey)

        if (touchError) {
          console.warn('[gmail-suggestions] cache touch failed:', touchError)
        }

        return NextResponse.json({ suggestions: cachedSuggestions })
      }
    }

    if (listResult.messages.length === 0) {
      const { error: emptyCacheError } = await supabase
        .from('gmail_suggestion_cache')
        .upsert(
          {
            user_id: user.id,
            scope_key: scopeKey,
            suggestions: [],
            inbox_fingerprint: inboxFingerprint,
            generated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,scope_key' },
        )

      if (emptyCacheError) {
        console.warn('[gmail-suggestions] empty-cache upsert failed:', emptyCacheError)
      }

      return NextResponse.json({ suggestions: [] })
    }

    const emails = await getEmails(
      tokenResult.accessToken,
      messageIds,
      'metadata',
    )

    const emailSummaries = emails
      .slice(0, 100)
      .map((email, i) => {
        const subject = (email.subject || 'No subject').replace(/\s+/g, ' ').trim()
        const from = (email.from || 'Unknown sender').replace(/\s+/g, ' ').trim()
        const preview = (email.body || '').slice(0, 180).replace(/\s+/g, ' ').trim() || '(no preview)'
        return `[${i + 1}] From: ${from} | Subject: ${subject} | Preview: ${preview}`
      })
      .join('\n')

    // These must be GOOGLE/WEB search queries inspired by inbox content - never
    // Gmail-search commands. The frontend routes clicks straight to the web search
    // endpoint, so nothing here should say "my email", "my inbox", "emails from X", etc.
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.6,
      max_tokens: 700,
      messages: [
        {
          role: 'system',
          content:
            'Below are summaries of a user\'s important recent emails (sender, subject, short preview). Your ' +
            'job is to spot companies, products, services, technical topics, or subjects mentioned in these ' +
            'emails that the person might want to research on GOOGLE or THE WEB - completely separate from their ' +
            'inbox. Generate 8 to 15 short, well-formed, genuinely web-searchable queries inspired by what is in ' +
            'these emails.\n\n' +
            'GOOD examples (web-searchable, no reference to email/inbox): "Vercel deployment best practices", ' +
            '"n8n workflow automation alternatives", "Stripe API rate limit handling", "How does OAuth token ' +
            'refresh work", "Best project management tools 2026".\n\n' +
            'BAD examples (never generate these - they reference searching mail): "Show emails from Vercel", ' +
            '"Find my verification email", "Search emails from n8n.io", "Latest email from X", "Any emails ' +
            'about Y".\n\n' +
            'Every suggestion must stand alone as something you would type into Google, with zero mention of ' +
            '"email", "inbox", "mail", "message", sender names as the subject of the query, or verification/' +
            'sign-in codes. Use the sender/subject/preview only as inspiration for the TOPIC, never as the ' +
            'subject of the query itself. Return STRICT JSON only, no markdown, no preamble: ' +
            '{"suggestions": string[]}. Each suggestion max ~14 words. If the emails do not contain enough ' +
            'concrete, web-searchable topics, return fewer suggestions rather than inventing generic ones.',
        },
        { role: 'user', content: emailSummaries },
      ],
    })

    const raw = completion.choices[0]?.message?.content?.trim() || '{}'

    let suggestions: GmailSuggestion[] = []
    try {
      const cleaned = raw.replace(/^```json\s*|```$/g, '').trim()
      const parsed = JSON.parse(cleaned)
      if (Array.isArray(parsed?.suggestions)) {
        const parsedSuggestions: unknown[] = parsed.suggestions
        suggestions = parsedSuggestions
          .map((suggestion: unknown, index: number) => {
            const fallbackEmail = emails[index % emails.length] || undefined
            return normalizeGmailSuggestion(suggestion, fallbackEmail)
          })
          .filter((suggestion): suggestion is GmailSuggestion => suggestion !== null)
          .slice(0, 20)
      }
    } catch (parseError) {
      logServerError('gmail-suggestions.parse-openai', parseError)
    }

    if (suggestions.length === 0) {
      suggestions = buildStructuredSuggestions(emails)
    }

    const sanitizedSuggestions = suggestions.filter((suggestion) => typeof suggestion?.query === 'string' && suggestion.query.trim().length > 0)

    const { error: cacheWriteError } = await supabase
      .from('gmail_suggestion_cache')
      .upsert(
        {
          user_id: user.id,
          scope_key: scopeKey,
          suggestions: sanitizedSuggestions,
          inbox_fingerprint: inboxFingerprint,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,scope_key' },
      )

    if (cacheWriteError) {
      logServerError('gmail-suggestions.cache-write', cacheWriteError)
    }

    return NextResponse.json({ suggestions: sanitizedSuggestions, error: false, reason: null })
  } catch (err) {
    const reason = inferFailureReason(err)
    logServerError(`gmail-suggestions.${reason}`, err)
    return NextResponse.json({ suggestions: [], error: true, reason })
  }
}
