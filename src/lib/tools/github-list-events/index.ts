import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { ToolError, defineTool } from '../types'

export const githubListEvents = defineTool({
  name: 'github_list_events',
  description: 'List push events associated with the signed-in user.',
  permissions: ['github.events.read'],
  needsApproval: false,
  input: z.object({
    installationId: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (userId, { installationId, limit }) => {
    const supabase = await createServerClient_()
    let query = supabase
      .from('github_push_events')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (installationId) {
      query = query.eq('installation_id', installationId)
    }
    const { data, error } = await query
    if (error) throw new ToolError('Could not load GitHub push events', 500)
    return data ?? []
  },
})
