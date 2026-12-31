import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/gmail/getValidAccessToken'
import { GmailApiError, listMessages, getEmails } from '@/lib/gmail-email-operations'
import { composeSearch, resolveScopes, ScopeError, type GmailSearchRequest, type ResolvedScopes } from '@/lib/gmail-scoped-tools'
import { buildScopedModelQuery } from '@/lib/gmail-scoped-tools/model-query'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

function sseEvent(payload: Record<string, unknown>) {
  return `data: ${JSON.stringify(payload)}\n\n`
}

async function buildGmailQuery(question: string): Promise<string> {
  const hasSpecificFilter = /(?:\b(?:from|to|cc|bcc|subject|after|before|newer_than|older_than|has:|filename:|label:|category:|list:|deliveredto:)|@[a-z0-9._%+-]+\.[a-z]{2,})/i.test(question)

  if (!hasSpecificFilter) {
    const wantsSent = /\b(?:sent|i sent|my sent (?:mail|items?)|outbox)\b/i.test(question)
    const wantsDrafts = /\b(?:drafts?|draft mail)\b/i.test(question)
    const wantsAll = /\b(?:all mail|everywhere|any folder)\b/i.test(question)
    const scope = wantsAll ? '' : wantsSent ? 'in:sent' : wantsDrafts ? 'in:drafts' : 'in:inbox'
    return scope
  }

  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0,
    max_tokens: 100,
    messages: [
      {
        role: 'system',
        content:
          'Convert the user question into a Gmail search query using Gmail search ' +
          'operators (from:, to:, subject:, after:, before:, newer_than:, has:attachment). ' +
          'Do NOT include in:inbox, in:sent, in:drafts, or in:anywhere; mailbox scope is ' +
          'applied separately. Return ONLY the query string, nothing else. If no specific ' +
          'filters apply, return an empty string.',
      },
      { role: 'user', content: question },
    ],
  })
  const llmQuery = completion.choices[0]?.message?.content?.trim() || ''
  const queryWithoutMailboxScope = llmQuery
    .replace(/\bin:(?:inbox|sent|drafts?|all|anywhere)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()

  const wantsSent = /\b(?:sent|i sent|my sent (?:mail|items?)|outbox)\b/i.test(question)
  const wantsDrafts = /\b(?:drafts?|draft mail)\b/i.test(question)
  const wantsAll = /\b(?:all mail|everywhere|any folder)\b/i.test(question)
  const scope = wantsAll ? '' : wantsSent ? 'in:sent' : wantsDrafts ? 'in:drafts' : 'in:inbox'

  return [scope, queryWithoutMailboxScope].filter(Boolean).join(' ').trim()
}

async function buildSearchRequest(question: string, resolved: ResolvedScopes | null): Promise<GmailSearchRequest> {
  if (!resolved) return { q: await buildGmailQuery(question) }
  return composeSearch(resolved, await buildScopedModelQuery(openai, question, resolved))
}

function parseRequestedCount(question: string, fallback = 10): number {
  const match = question.match(/\b(?:top|last|latest)\s+(\d{1,2})\b/i)
  const requestedCount = match ? Number.parseInt(match[1], 10) : fallback
  return Math.min(Math.max(requestedCount, 1), 25)
}

type SendIntent = { isSendIntent: boolean; to?: string; subject?: string; body?: string }

// Only explicit set/list language takes this deterministic path. Ambiguous mailbox
// questions stay on synthesis so they can be answered with reasoning and citations.
const listIntentPattern = /(?:\b(?:list|display|find)\b[\s\S]{0,80}\b(?:emails?|mails?|messages?)\b|\bshow(?:\s+me)?\b[\s\S]{0,80}\b(?:emails?|mails?|messages?)\b|\bunread\s+(?:emails?|mails?)\b|\b(?:emails?|mails?)\s+(?:from|about)\b|\bwhat\s+(?:emails?|mails?)\b|\b(?:top|latest|last|most recent)\b[\s\S]{0,40}\b(?:emails?|mails?|messages?)\b)/i

function isEmailListIntent(question: string) {
  return listIntentPattern.test(question)
}

type DeleteCandidate = {
  id: string
  threadId: string
  subject: string
  from: string
  date: string
}

const deleteActionPattern = /\b(?:delete|trash|remove)\b|\bget rid of\b/i
const emailReferencePattern = /\b(?:email|emails|message|messages|mail|latest|last|from|subject|it|that|this)\b/i
const bulkDeletePattern = /\b(?:emails|messages)\b|\b(?:all|unread)\b[\s\S]{0,40}\b(?:mail|emails|messages)\b/i
const BULK_DELETE_CAP = 50

function isDeleteIntent(question: string) {
  return deleteActionPattern.test(question) && emailReferencePattern.test(question)
}

function isLatestDeleteIntent(question: string) {
  return /\b(?:latest|last)\b/i.test(question)
}

function isBulkDeleteIntent(question: string) {
  return isDeleteIntent(question) && bulkDeletePattern.test(question)
}

function parseBulkDeleteCount(question: string) {
  const match = question.match(/\b(?:top|last|latest)\s+(\d{1,3})\b/i)
  const requestedCount = match ? Number.parseInt(match[1], 10) : BULK_DELETE_CAP
  return {
    requestedCount,
    count: Math.min(Math.max(requestedCount, 1), BULK_DELETE_CAP),
    wasCapped: requestedCount > BULK_DELETE_CAP,
  }
}

async function detectSendIntent(question: string): Promise<SendIntent> {
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0,
    max_tokens: 400,
    messages: [
      {
        role: 'system',
        content:
          'Determine if the user is asking to SEND or REPLY to an email (not just search/read). ' +
          'Respond with strict JSON only: {"isSendIntent": boolean, "to": string|null, ' +
          '"subject": string|null, "body": string|null}. If isSendIntent is true but the ' +
          'recipient is unclear, leave "to" empty. Draft a reasonable subject and body from ' +
          'context when possible.',
      },
      { role: 'user', content: question },
    ],
  })

  const raw = completion.choices[0]?.message?.content || '{}'
  console.log('[detectSendIntent] raw response:', raw)

  try {
    const intent = JSON.parse(raw) as SendIntent
    const emailPattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    const fallbackTo = question.match(emailPattern)?.[0]

    return {
      ...intent,
      to: intent.to || fallbackTo || '',
    }
  } catch {
    console.warn('[detectSendIntent] failed to parse, raw was:', raw)
    return { isSendIntent: false }
  }
}

export async function POST(req: NextRequest) {
  const supabase = await createServerClient_()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const missing = await missingPermissions(user.id, [
    'gmail.messages.search',
    'gmail.messages.read',
    'gmail.ai.process',
  ])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const { question, scopes } = await req.json()
  if (!question || typeof question !== 'string' || !question.trim()) {
    return NextResponse.json({ error: 'Question is required' }, { status: 400 })
  }

  let resolved: ResolvedScopes | null = null
  try {
    resolved = resolveScopes(scopes)
  } catch (error) {
    if (error instanceof ScopeError) return NextResponse.json({ error: error.message, reason: 'invalid_scope' }, { status: error.status })
    throw error
  }
  const scopeSummary = resolved?.labels.join(' + ') || ''
  const emailUrl = (id: string) => `https://mail.google.com/mail/u/0/#${resolved?.viewFolder ?? 'inbox'}/${id}`

  const tokenResult = await getValidAccessToken(user.id, supabase)
  if (!tokenResult.ok) {
    return NextResponse.json(
      {
        error:
          tokenResult.reason === 'reauth_required'
            ? 'Your Gmail connection has expired. Please reconnect in Settings.'
            : tokenResult.reason === 'not_connected'
              ? 'Gmail not connected'
              : 'Gmail connection expired, please reconnect',
        reason: tokenResult.reason,
      },
      { status: 409 },
    )
  }
  const accessToken = tokenResult.accessToken

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()
      const send = (payload: Record<string, unknown>) => controller.enqueue(encoder.encode(sseEvent(payload)))
      const announceScope = (search: GmailSearchRequest) => {
        if (resolved) send({ type: 'scope_applied', scopes: resolved.labels, query: search.q })
      }

      try {
        if (isDeleteIntent(question)) {
          if (resolved && !resolved.trashActionAllowed) {
            const message = `Emails in ${scopeSummary} can't be moved to Trash from here.`
            send({ type: 'sources', sources: [] })
            send({ type: 'stream', content: message })
            send({ type: 'done', content: message })
            controller.close()
            return
          }
          send({ type: 'fetching', message: 'Finding the email to move to Trash...' })

          const latestDelete = isLatestDeleteIntent(question)
          const bulkDelete = isBulkDeleteIntent(question)
          const bulkCount = parseBulkDeleteCount(question)
          // "latest" and "last" are deterministic: use Gmail's inbox ordering and
          // never let an LLM-generated keyword change which message is selected.
          const hasSpecificFilter = /(?:\b(?:from|to|cc|bcc|subject|after|before|newer_than|older_than|has:|filename:|label:|category:|list:|deliveredto:)|@[a-z0-9._%+-]+\.[a-z]{2,})/i.test(question)
          const search = latestDelete && !hasSpecificFilter && resolved ? composeSearch(resolved, '') : latestDelete && !hasSpecificFilter ? { q: 'in:inbox' } : await buildSearchRequest(question, resolved)
          announceScope(search)
          const listResult = await listMessages(accessToken, {
            ...search,
            maxResults: bulkDelete ? bulkCount.count : latestDelete ? 1 : 25,
          })
          const emails = await getEmails(
            accessToken,
            listResult.messages.map((message) => message.id),
            'full',
          )
          const candidates: DeleteCandidate[] = emails.map((email) => ({
            id: email.id,
            threadId: email.threadId,
            subject: email.subject,
            from: email.from,
            date: email.date,
          }))

          if (candidates.length === 0) {
            send({ type: 'error', error: 'No matching email was found to move to Trash.' })
          } else if (bulkDelete) {
            send({
              type: 'confirm_bulk_delete',
              emails: candidates,
              requestedCount: bulkCount.requestedCount,
              appliedCount: candidates.length,
              wasCapped: bulkCount.wasCapped,
              cap: BULK_DELETE_CAP,
            })
          } else if (candidates.length > 1 && !latestDelete) {
            send({ type: 'disambiguation', candidates })
          } else {
            send({ type: 'confirm_delete', email: candidates[0] })
          }
          controller.close()
          return
        }

        const intent = await detectSendIntent(question)
        if (intent.isSendIntent) {
          send({
            type: 'draft',
            to: intent.to || '',
            subject: intent.subject || '',
            body: intent.body || '',
          })
          controller.close()
          return
        }

        if (isEmailListIntent(question)) {
          send({ type: 'fetching', message: 'Fetching your emails...' })

          const search = await buildSearchRequest(question, resolved)
          announceScope(search)
          const listResult = await listMessages(accessToken, {
            ...search,
            maxResults: parseRequestedCount(question),
          })
          const emails = await getEmails(
            accessToken,
            listResult.messages.map((m) => m.id),
            'full',
          )

          if (resolved && emails.length === 0) {
            const emptyText = `I couldn't find any emails matching that in ${scopeSummary}.`
            send({ type: 'sources', sources: [] })
            send({ type: 'stream', content: emptyText })
            send({ type: 'done', content: emptyText })
            controller.close()
            return
          }

          send({
            type: 'email_list_choice',
            emails: emails.map((email) => ({
              id: email.id,
              threadId: email.threadId,
              from: email.from,
              subject: email.subject,
              date: email.date,
              snippet: (email.bodyHtml || email.body).replace(/<[^>]+>/g, '').slice(0, 200),
              body: email.body,
              bodyType: email.bodyType,
              bodyHtml: email.bodyHtml,
            })),
          })
          send({ type: 'done', content: '' })
          controller.close()
          return
        }

        send({ type: 'reading', state: 'searching', message: 'Searching your mailbox...' })

        const search = await buildSearchRequest(question, resolved)
        announceScope(search)
        const listResult = await listMessages(accessToken, {
          ...search,
          maxResults: parseRequestedCount(question),
        })

        if (listResult.messages.length === 0) {
          if (isEmailListIntent(question)) {
            send({ type: 'email_list_choice', emails: [] })
            send({ type: 'done', content: '' })
            controller.close()
            return
          }
          send({ type: 'sources', sources: [] })
          const emptyText = `I couldn't find any emails matching that${scopeSummary ? ` in ${scopeSummary}` : ''}.`
          send({ type: 'stream', content: emptyText })
          send({ type: 'done', content: emptyText })
          controller.close()
          return
        }

        send({ type: 'reading', state: 'reviewing', message: 'Reading matching emails...' })

        const emails = await getEmails(
          accessToken,
          listResult.messages.map((m) => m.id),
          'full',
        )

        const sources = emails.map((email) => ({
          title: email.subject,
          url: emailUrl(email.id),
          description: `${email.from} · ${email.date}`,
        }))
        send({ type: 'sources', sources })

        send({ type: 'reading', state: 'synthesizing', message: 'Synthesizing the answer...' })

        const prompt = `Answer the user's question about their mailbox using only the emails below.
      ${scopeSummary ? `The emails were pre-filtered to: ${scopeSummary}.\n` : ''}
Cite which email each claim comes from using [1], [2], etc matching the order given.
Be concise. If the emails don't answer the question, say so plainly.

Question: ${question}

Emails:
${emails
  .map(
    (email, i) =>
      `[${i + 1}] From: ${email.from} | Subject: ${email.subject} | Date: ${email.date}\n${email.body.slice(0, 1500)}`,
  )
  .join('\n\n')}`

        const completion = await openai.chat.completions.create({
          model: 'gpt-4o-mini',
          temperature: 0.3,
          max_tokens: 1200,
          stream: true,
          messages: [{ role: 'system', content: prompt }],
        })

        let finalText = ''
        for await (const chunk of completion) {
          const delta = chunk.choices[0]?.delta?.content || ''
          if (!delta) continue
          finalText += delta
          send({ type: 'stream', content: delta })
        }

        send({ type: 'done', content: finalText })
        controller.close()
      } catch (error) {
        const message = error instanceof GmailApiError && error.status === 401
          ? 'Your Gmail connection is no longer authorized. Please reconnect in Settings.'
          : error instanceof Error ? error.message : 'Gmail search failed'
        send({ type: 'error', error: message })
        controller.close()
      }
    },
  })

  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
}
