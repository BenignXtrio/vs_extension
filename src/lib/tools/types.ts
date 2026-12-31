import type { z } from 'zod'
import type { Permission } from '../permissions/catalog'

export interface Tool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string
  description: string
  permissions: readonly Permission[]
  needsApproval: boolean
  input: S
  run(userId: string, input: z.infer<S>): Promise<unknown>
}

export const defineTool = <S extends z.ZodTypeAny>(tool: Tool<S>) => tool

export class ToolError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message)
  }
}
