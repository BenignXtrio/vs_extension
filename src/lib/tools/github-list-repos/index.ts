import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { listInstallationRepos } from '@/lib/github/push'
import { ToolError, defineTool } from '../types'

export const githubListRepos = defineTool({
  name: 'github_list_repos',
  description: 'List repositories for an installation owned by the signed-in user.',
  permissions: ['github.repos.read'],
  needsApproval: false,
  input: z.object({
    installationId: z.number().int().positive(),
    q: z.string().max(200).default(''),
  }),
  run: async (userId, { installationId, q }) => {
    const supabase = await createServerClient_()
    const { data, error } = await supabase
      .from('github_installations')
      .select('id')
      .eq('installation_id', installationId)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new ToolError('Could not verify GitHub connection', 500)
    if (!data) throw new ToolError('GitHub installation not found', 404)
    return listInstallationRepos(installationId, q)
  },
})
