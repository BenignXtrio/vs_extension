import { createApproval, redeemApproval } from '../permissions/approval'
import type { Permission } from '../permissions/catalog'
import { missingPermissions } from '../permissions/check'
import { TOOLS } from './registry'
import { ToolError } from './types'

export type ToolResult =
  | { status: 'ok'; data: unknown }
  | { status: 'denied'; missing: Permission[] }
  | { status: 'approval_required'; approval: string; preview: unknown }
  | { status: 'error'; message: string; code: number }

export async function runTool(
  userId: string,
  name: string,
  rawInput: unknown,
  approval?: string,
): Promise<ToolResult> {
  const tool = TOOLS.get(name)
  if (!tool) return { status: 'error', message: 'Unknown tool', code: 404 }

  const parsed = tool.input.safeParse(rawInput)
  if (!parsed.success) return { status: 'error', message: 'Invalid input', code: 400 }

  const missing = await missingPermissions(userId, tool.permissions)
  if (missing.length) return { status: 'denied', missing }

  if (tool.needsApproval) {
    if (!approval) {
      return {
        status: 'approval_required',
        approval: createApproval(userId, name, parsed.data),
        preview: parsed.data,
      }
    }
    if (!(await redeemApproval(approval, userId, name, parsed.data))) {
      return {
        status: 'error',
        message: 'Approval is invalid, expired or already used',
        code: 403,
      }
    }
  }

  try {
    return { status: 'ok', data: await tool.run(userId, parsed.data) }
  } catch (error) {
    if (error instanceof ToolError) {
      return { status: 'error', message: error.message, code: error.status }
    }
    console.error(`[tool:${name}] failed`, error instanceof Error ? error.name : '')
    return { status: 'error', message: 'The tool failed. Try again.', code: 500 }
  }
}
