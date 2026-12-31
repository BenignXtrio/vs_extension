import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { getValidAccessToken } from '@/lib/slack/getValidAccessToken'
import {
  deleteScheduledMessage,
  createConversation,
  archiveConversation,
  sendMessage,
  SlackApiError,
  SlackOperationError,
  SlackPermissionError,
} from '@/lib/slack-operations'
import { missingPermissions } from '@/lib/permissions/check'
import { runTool } from '@/lib/tools/run'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type ActionRequest = {
  action: string
  // For delete_scheduled_message
  channel?: string
  scheduledMessageId?: string
  // For create_channel
  name?: string
  isPrivate?: boolean
  // For archive_channel
  // Uses channel
  // For send_message
  text?: string
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerClient_()
    const { data: { user } } = await supabase.auth.getUser()

    // Check authentication
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Parse request body
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const { action, channel, scheduledMessageId, name, isPrivate, text } = body as ActionRequest

    // Validate action parameter
    if (!action || typeof action !== 'string') {
      return NextResponse.json({ error: 'action is required and must be a string' }, { status: 400 })
    }

    const actionPermissions: Record<string, readonly ('slack.scheduled_messages.manage' | 'slack.channels.manage' | 'slack.messages.send')[]> = {
      delete_scheduled_message: ['slack.scheduled_messages.manage'],
      create_channel: ['slack.channels.manage'],
      archive_channel: ['slack.channels.manage'],
      send_message: ['slack.messages.send'],
    }
    const needed = actionPermissions[action]
    if (!needed) return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
    const missing = await missingPermissions(user.id, needed)
    if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

    // Get valid Slack access token
    const tokenResult = await getValidAccessToken(user.id, supabase)
    if (!tokenResult.ok) {
      return NextResponse.json(
        { error: 'Slack not connected', reason: 'not_connected' },
        { status: 409 }
      )
    }

    const accessToken = tokenResult.accessToken

    // Handle different actions
    if (action === 'delete_scheduled_message') {
      return handleDeleteScheduledMessage(accessToken, channel, scheduledMessageId)
    }

    if (action === 'create_channel') {
      return handleCreateChannel(accessToken, name, isPrivate)
    }

    if (action === 'archive_channel') {
      return handleArchiveChannel(accessToken, channel)
    }

    if (action === 'send_message') {
      return handleSendMessage(user.id, channel, text, typeof body.approval === 'string' ? body.approval : undefined)
    }

    // Unknown action
    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  } catch (error) {
    return handleError(error)
  }
}

async function handleDeleteScheduledMessage(
  accessToken: string,
  channel: string | undefined,
  scheduledMessageId: string | undefined
): Promise<NextResponse> {
  try {
    // Validate required parameters
    if (!channel || typeof channel !== 'string' || !channel.trim()) {
      return NextResponse.json({ error: 'channel is required' }, { status: 400 })
    }

    if (!scheduledMessageId || typeof scheduledMessageId !== 'string' || !scheduledMessageId.trim()) {
      return NextResponse.json({ error: 'scheduledMessageId is required' }, { status: 400 })
    }

    // Delete the scheduled message
    await deleteScheduledMessage(accessToken, channel.trim(), scheduledMessageId.trim())

    return NextResponse.json({
      success: true,
      message: 'Scheduled message deleted successfully',
    })
  } catch (error) {
    console.error('[slack-confirm-action] delete_scheduled_message error:', error)
    return handleError(error)
  }
}

async function handleCreateChannel(
  accessToken: string,
  name: string | undefined,
  isPrivate: boolean | undefined
): Promise<NextResponse> {
  try {
    // Validate required parameters
    if (!name || typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'name is required and must be a non-empty string' }, { status: 400 })
    }

    // Validate isPrivate parameter
    const isPrivateFlag = typeof isPrivate === 'boolean' ? isPrivate : false

    // Create the channel
    const channelInfo = await createConversation(accessToken, name.trim(), isPrivateFlag)

    return NextResponse.json({
      success: true,
      message: `Channel #${channelInfo.name} created successfully`,
      channelInfo,
    })
  } catch (error) {
    console.error('[slack-confirm-action] create_channel error:', error)
    return handleError(error)
  }
}

async function handleArchiveChannel(
  accessToken: string,
  channel: string | undefined
): Promise<NextResponse> {
  try {
    // Validate required parameters
    if (!channel || typeof channel !== 'string' || !channel.trim()) {
      return NextResponse.json({ error: 'channel is required' }, { status: 400 })
    }

    // Archive the channel
    await archiveConversation(accessToken, channel.trim())

    return NextResponse.json({
      success: true,
      message: 'Channel archived successfully',
    })
  } catch (error) {
    console.error('[slack-confirm-action] archive_channel error:', error)
    return handleError(error)
  }
}

async function handleSendMessage(
  userId: string,
  channel: string | undefined,
  text: string | undefined,
  approval: string | undefined,
): Promise<NextResponse> {
  try {
    // Validate required parameters
    if (!channel || typeof channel !== 'string' || !channel.trim()) {
      return NextResponse.json({ error: 'channel is required' }, { status: 400 })
    }

    if (!text || typeof text !== 'string' || !text.trim()) {
      return NextResponse.json({ error: 'text is required and must be non-empty' }, { status: 400 })
    }

    const result = await runTool(
      userId,
      'slack_send_message',
      { channelId: channel.trim(), text: text.trim() },
      approval,
    )
    const status =
      result.status === 'denied' ? 403 :
      result.status === 'error' ? result.code : 200
    return NextResponse.json(result, { status })
  } catch (error) {
    console.error('[slack-confirm-action] send_message error:', error)
    return handleError(error)
  }
}

function handleError(error: unknown): NextResponse {
  // Handle Slack permission errors
  if (error instanceof SlackPermissionError) {
    return NextResponse.json(
      {
        error: error.message,
        reason: 'reauth_required',
        requiredScopes: error.requiredScopes,
      },
      { status: 409 }
    )
  }

  // Handle Slack API errors
  if (error instanceof SlackApiError) {
    const status = error.status === 401 ? 409 : error.status
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        reason: error.status === 401 || error.code === 'missing_scope' ? 'reauth_required' : undefined,
      },
      { status }
    )
  }

  // Handle Slack operation errors
  if (error instanceof SlackOperationError) {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }

  // Handle unexpected errors
  console.error('[slack-confirm-action] unhandled error:', error)
  return NextResponse.json(
    { error: 'An unexpected error occurred' },
    { status: 500 }
  )
}