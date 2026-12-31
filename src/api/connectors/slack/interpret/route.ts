import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import {
  getMessage,
  getPermalink,
  assertSlackHistoryScope,
  assertSlackScopes,
  searchMessages,
  listUsers,
  getUser,
  getUserPresence,
  resolveUserId,
  listChannels,
  getChannelInfo,
  listChannelMembers,
  resolveChannelId,
  getThread,
  listScheduledMessages,
  SlackApiError,
  SlackOperationError,
  SlackPermissionError,
} from '@/lib/slack-operations'
import { missingPermissions } from '@/lib/permissions/check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
const slackLinkPattern = /slack\.com\/archives\/([A-Z0-9]+)\/p(\d{16})/i

type SlackIntent =
  | { intent: 'get_message' }
  | { intent: 'search_messages'; query: string; count: number }
  | { intent: 'send_message'; channel: string | null; text: string | null }
  | { intent: 'list_users' }
  | { intent: 'get_user'; nameOrId: string }
  | { intent: 'get_user_presence'; nameOrId: string }
  | { intent: 'list_channels' }
  | { intent: 'get_channel_info'; channelName: string }
  | { intent: 'list_members'; channelName: string }
  | { intent: 'get_thread' }
  | { intent: 'list_scheduled_messages'; channelName: string | null }
  | { intent: 'delete_scheduled_message'; channelName: string; scheduledMessageId: string }
  | { intent: 'create_channel'; name: string; isPrivate: boolean }
  | { intent: 'archive_channel'; channelName: string }
  | { intent: 'add_reaction'; emoji: string }
  | { intent: 'unclear'; reason: string }

function parseSlackLink(text: string): { channel: string; timestamp: string } | null {
  const match = text.match(slackLinkPattern)
  if (!match) return null
  const raw = match[2]
  return { channel: match[1], timestamp: `${raw.slice(0, -6)}.${raw.slice(-6)}` }
}

function extractChannelName(text: string): string | null {
  // Try to extract channel name from #channel mention
  const hashMatch = text.match(/#([\w-]+)/i)
  if (hashMatch) return hashMatch[1]

  // Try to extract from "channel X" or "the X channel" patterns
  const channelPattern = /(?:channel|the|#)\s+(?:called\s+)?['"]?([a-z0-9_-]+)['"]?/i
  const match = text.match(channelPattern)
  if (match) return match[1]

  return null
}

function extractChannelNameForCreate(text: string): string | null {
  // Extract channel name from "create a channel called X" or "create #X"
  const patterns = [
    /create\s+(?:a\s+)?(?:channel\s+)?(?:called\s+)?['"]?([a-z0-9_-]+)['"]?/i,
    /create\s+#([\w-]+)/i,
    /#([\w-]+)/i,
    /channel\s+['"]?([a-z0-9_-]+)['"]?/i,
  ]

  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match) return match[1]
  }

  return null
}

async function classifyIntent(question: string, hasEmbeddedLink: boolean): Promise<SlackIntent> {
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    temperature: 0,
    max_tokens: 500,
    messages: [
      {
        role: 'system',
        content: `Classify what the user wants to do with Slack. Respond with strict JSON only, matching one of these shapes exactly:

{"intent":"get_message"} - a Slack message link is present and user wants that specific message
{"intent":"search_messages","query":string,"count":number} - find/read N messages. Build "query" using Slack syntax where the user's own words imply it: in:#channel-name (from a mentioned channel like "#good" or "the good channel" - the user does NOT need to type "in:" themselves, infer it), from:@user, after:YYYY-MM-DD, before:YYYY-MM-DD, quoted phrases. Count rules: singular "the message" / "a message" / "that message" means 1; an explicit number means that number; bare "latest"/"recent"/"last" with no number means 5 (never assume all); no count language also means 5; cap at 20.
{"intent":"send_message","channel":string|null,"text":string|null} - send a new message. Never invent a channel ID from a name.
{"intent":"list_users"} - "who's in the workspace", "list all users"
{"intent":"get_user","nameOrId":string} - "who is X", "get info on user X"
{"intent":"get_user_presence","nameOrId":string} - "is X online/away"
{"intent":"list_channels"} - "show me all channels", "what channels exist"
{"intent":"get_channel_info","channelName":string} - "tell me about #channel", channel details. Extract the channel name after # or the channel name mentioned
{"intent":"list_members","channelName":string} - "who's in #channel". Extract the channel name after # or mentioned
{"intent":"get_thread"} - a Slack message link is present AND user wants the whole thread/replies, not just the one message
{"intent":"list_scheduled_messages","channelName":string|null} - "what's scheduled", "pending scheduled messages"
{"intent":"delete_scheduled_message","channelName":string,"scheduledMessageId":string} - cancel a specific scheduled message (only if an ID is explicitly given in the conversation; otherwise use unclear)
{"intent":"create_channel","name":string,"isPrivate":boolean} - "create a channel called X" or "create #channel-name". Extract the channel name. isPrivate is true if user says "private" or "group", false otherwise
{"intent":"archive_channel","channelName":string} - "archive #channel" or "delete #channel". Extract the channel name after # or the channel name mentioned. This is REQUIRED - if user says archive/delete/close but gives NO channel name, use unclear instead
{"intent":"add_reaction","emoji":string} - "react with 👍", requires a Slack link to be present; emoji name without colons
{"intent":"unclear","reason":string} - anything else, or missing required info (especially if archive/delete/close is requested without a channel name)

IMPORTANT for archive_channel: If the user wants to archive/delete/close a channel but DOES NOT specify which channel, return {"intent":"unclear","reason":"Please specify which channel to archive (e.g., #channel-name)"}.

A Slack message link is ${hasEmbeddedLink ? 'PRESENT' : 'NOT present'}. If add_reaction or get_thread is requested without a link present, return unclear instead.`,
      },
      { role: 'user', content: question },
    ],
  })

  try {
    const parsed = JSON.parse(completion.choices[0]?.message?.content || '{}') as SlackIntent
    const validIntents = [
      'get_message',
      'search_messages',
      'send_message',
      'list_users',
      'get_user',
      'get_user_presence',
      'list_channels',
      'get_channel_info',
      'list_members',
      'get_thread',
      'list_scheduled_messages',
      'delete_scheduled_message',
      'create_channel',
      'archive_channel',
      'add_reaction',
      'unclear',
    ]
    if (validIntents.includes(parsed.intent)) return parsed
  } catch {
    // Continue to fallback
  }

  return { intent: 'unclear', reason: 'Could not understand the request' }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerClient_()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const missing = await missingPermissions(user.id, ['slack.messages.read', 'slack.ai.process'])
    if (missing.length) {
      return NextResponse.json({ error: 'Denied', missing }, { status: 403 })
    }

    const body = await request.json().catch(() => null)
    const question = body && typeof body.question === 'string' ? body.question.trim() : ''

    if (!question) {
      return NextResponse.json({ error: 'question is required' }, { status: 400 })
    }

    const tokenResult = await getValidAccessToken(user.id, supabase)
    if (!tokenResult.ok) {
      return NextResponse.json(
        { error: 'Slack not connected', reason: 'not_connected' },
        { status: 409 }
      )
    }

    const accessToken = tokenResult.accessToken
    const scope = tokenResult.connection.scope

    const embeddedLink = parseSlackLink(question)
    const intent = await classifyIntent(question, embeddedLink !== null)

    // Handle: get_message
    if (intent.intent === 'get_message') {
      if (!embeddedLink) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'A Slack message link is required for direct lookup.',
        })
      }
      assertSlackHistoryScope(scope, embeddedLink.channel)
      const message = await getMessage(accessToken, embeddedLink.channel, embeddedLink.timestamp)
      const permalink = await getPermalink(accessToken, embeddedLink.channel, embeddedLink.timestamp)
      return NextResponse.json({
        type: 'message',
        message: { ...message, permalink },
      })
    }

    // Handle: search_messages
    if (intent.intent === 'search_messages') {
      assertSlackScopes(scope, ['search:read'])
      const requestedCount = Number.isFinite(intent.count) && intent.count > 0 ? Math.min(intent.count, 20) : 5
      const results = await searchMessages(accessToken, intent.query, requestedCount)
      return NextResponse.json({
        type: 'search_results',
        query: intent.query,
        total: results.total,
        matches: results.matches,
      })
    }

    // Handle: send_message
    if (intent.intent === 'send_message') {
      return NextResponse.json({
        type: 'send_confirmation',
        action: 'send_message',
        channel: intent.channel,
        text: intent.text,
      })
    }

    // Handle: list_users
    if (intent.intent === 'list_users') {
      assertSlackScopes(scope, ['users:read'])
      const { users } = await listUsers(accessToken, { limit: 200 })
      return NextResponse.json({
        type: 'user_list',
        users,
        count: users.length,
      })
    }

    // Handle: get_user
    if (intent.intent === 'get_user') {
      assertSlackScopes(scope, ['users:read'])
      const userId = intent.nameOrId.startsWith('U')
        ? intent.nameOrId
        : await resolveUserId(accessToken, intent.nameOrId)
      if (!userId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a user matching "${intent.nameOrId}"`,
        })
      }
      const foundUser = await getUser(accessToken, userId)
      return NextResponse.json({ type: 'user_detail', user: foundUser })
    }

    // Handle: get_user_presence
    if (intent.intent === 'get_user_presence') {
      assertSlackScopes(scope, ['users:read'])
      const userId = intent.nameOrId.startsWith('U')
        ? intent.nameOrId
        : await resolveUserId(accessToken, intent.nameOrId)
      if (!userId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a user matching "${intent.nameOrId}"`,
        })
      }
      const presence = await getUserPresence(accessToken, userId)
      const foundUser = await getUser(accessToken, userId)
      return NextResponse.json({ type: 'user_presence', user: foundUser, ...presence })
    }

    // Handle: list_channels
    if (intent.intent === 'list_channels') {
      assertSlackScopes(scope, ['channels:read'])
      const { channels, nextCursor } = await listChannels(accessToken, { limit: 200 })
      return NextResponse.json({
        type: 'channel_list',
        channels,
        count: channels.length,
        nextCursor,
      })
    }

    // Handle: get_channel_info
    if (intent.intent === 'get_channel_info') {
      assertSlackScopes(scope, ['channels:read'])
      const channelId = intent.channelName.startsWith('C')
        ? intent.channelName
        : await resolveChannelId(accessToken, intent.channelName)
      if (!channelId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a channel matching "${intent.channelName}"`,
        })
      }
      const channelInfo = await getChannelInfo(accessToken, channelId)
      return NextResponse.json({ type: 'channel_info', channelInfo })
    }

    // Handle: list_members
    if (intent.intent === 'list_members') {
      assertSlackScopes(scope, ['channels:read'])
      const channelId = intent.channelName.startsWith('C')
        ? intent.channelName
        : await resolveChannelId(accessToken, intent.channelName)
      if (!channelId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a channel matching "${intent.channelName}"`,
        })
      }
      const { members } = await listChannelMembers(accessToken, channelId, { limit: 200 })
      const resolvedUsers = await Promise.all(
        members.slice(0, 50).map((id) => getUser(accessToken, id).catch(() => null))
      )
      return NextResponse.json({
        type: 'member_list',
        channel: channelId,
        members: resolvedUsers.filter((u): u is NonNullable<typeof u> => u !== null),
        totalCount: members.length,
      })
    }

    // Handle: get_thread
    if (intent.intent === 'get_thread') {
      if (!embeddedLink) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'A Slack message link is required to fetch a thread.',
        })
      }
      assertSlackHistoryScope(scope, embeddedLink.channel)
      const thread = await getThread(accessToken, embeddedLink.channel, embeddedLink.timestamp, 100)
      return NextResponse.json({ type: 'thread', ...thread })
    }

    // Handle: list_scheduled_messages
    if (intent.intent === 'list_scheduled_messages') {
      const channelId = intent.channelName
        ? intent.channelName.startsWith('C')
          ? intent.channelName
          : await resolveChannelId(accessToken, intent.channelName)
        : undefined
      const { scheduledMessages } = await listScheduledMessages(accessToken, channelId ? { channel: channelId } : {})
      return NextResponse.json({
        type: 'scheduled_message_list',
        scheduledMessages,
      })
    }

    // Handle: delete_scheduled_message
    if (intent.intent === 'delete_scheduled_message') {
      // Validate channel name
      if (!intent.channelName || !intent.channelName.trim()) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'Please specify which channel the scheduled message is in. For example: "cancel the scheduled message in #announcements with ID xyz"',
        })
      }

      // Validate scheduled message ID
      if (!intent.scheduledMessageId || !intent.scheduledMessageId.trim()) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'Please provide the scheduled message ID. You can find this in the list of scheduled messages.',
        })
      }

      console.log('[slack-interpret] delete_scheduled_message - channel:', intent.channelName, 'id:', intent.scheduledMessageId)

      const channelId = intent.channelName.startsWith('C')
        ? intent.channelName
        : await resolveChannelId(accessToken, intent.channelName)
      
      if (!channelId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a channel matching "${intent.channelName}". Please verify the channel name.`,
        })
      }
      
      return NextResponse.json({
        type: 'confirm_delete_scheduled_message',
        action: 'delete_scheduled_message',
        channel: channelId,
        scheduledMessageId: intent.scheduledMessageId.trim(),
      })
    }

    // Handle: create_channel
    if (intent.intent === 'create_channel') {
      // Validate that we have a channel name
      if (!intent.name || !intent.name.trim()) {
        return NextResponse.json({
          type: 'channel_name_needed',
          purpose: 'create',
        })
      }

      console.log('[slack-interpret] create_channel - name:', intent.name, 'isPrivate:', intent.isPrivate)
      
      return NextResponse.json({
        type: 'confirm_create_channel',
        action: 'create_channel',
        name: intent.name.trim(),
        isPrivate: intent.isPrivate === true,
      })
    }

    // Handle: archive_channel
    if (intent.intent === 'archive_channel') {
      // Validate that we have a channel name
      if (!intent.channelName || !intent.channelName.trim()) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'Please specify which channel to archive. For example: "archive #general" or "delete the announcements channel"',
        })
      }

      console.log('[slack-interpret] archive_channel - resolving channel:', intent.channelName)
      
      const channelId = intent.channelName.startsWith('C')
        ? intent.channelName
        : await resolveChannelId(accessToken, intent.channelName)
      
      if (!channelId) {
        return NextResponse.json({
          type: 'unclear',
          reason: `Could not find a channel matching "${intent.channelName}". Please check the channel name and try again.`,
        })
      }
      
      const channelInfo = await getChannelInfo(accessToken, channelId)
      return NextResponse.json({
        type: 'confirm_archive_channel',
        action: 'archive_channel',
        channel: channelId,
        channelName: channelInfo.name,
      })
    }

    // Handle: add_reaction
    if (intent.intent === 'add_reaction') {
      if (!embeddedLink) {
        return NextResponse.json({
          type: 'unclear',
          reason: 'A Slack message link is required to react to a message.',
        })
      }
      assertSlackScopes(scope, ['reactions:write'])
      // Note: In production, you might want to make this a confirmation too
      // For now, returning success directly
      return NextResponse.json({
        type: 'reaction_confirmation',
        action: 'add_reaction',
        channel: embeddedLink.channel,
        timestamp: embeddedLink.timestamp,
        emoji: intent.emoji,
      })
    }

    // Default: unclear intent
    console.log('[slack-interpret] unclear intent:', intent)
    return NextResponse.json({ 
      type: 'unclear', 
      reason: intent.reason || 'I didn\'t understand that request. Try asking me to search messages, list users, create channels, or archive channels.',
    })
  } catch (error) {
    console.error('[slack-interpret] error:', error)

    if (error instanceof SlackPermissionError) {
      return NextResponse.json(
        { error: error.message, reason: 'reauth_required' },
        { status: 409 }
      )
    }

    if (error instanceof SlackApiError) {
      return NextResponse.json(
        {
          error: error.message,
          reason: error.status === 401 || error.code === 'missing_scope' ? 'reauth_required' : undefined,
        },
        { status: error.status === 401 ? 409 : error.status }
      )
    }

    if (error instanceof SlackOperationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to interpret Slack request' }, { status: 500 })
  }
}