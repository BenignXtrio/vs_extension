import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { listBranches } from '@/lib/github/push'
import { ToolError, defineTool } from '../types'

export const githubListBranches = defineTool({
  name: 'github_list_branches',
  description: 'List branches for a repository owned through a GitHub installation.',
  permissions: ['github.repos.read'],
  needsApproval: false,
  input: z.object({
    installationId: z.number().int().positive(),
    repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  }),
  run: async (userId, { installationId, repo }) => {
    const supabase = await createServerClient_()
    const { data, error } = await supabase
      .from('github_installations')
      .select('id')
      .eq('installation_id', installationId)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new ToolError('Could not verify GitHub connection', 500)
    if (!data) throw new ToolError('GitHub installation not found', 404)
    const [owner, repository] = repo.split('/')
    return listBranches(installationId, owner, repository)
  },
})
