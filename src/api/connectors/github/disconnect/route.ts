import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import {
  GITHUB_API,
  createAppJwt,
  githubHeaders,
  invalidateInstallationToken,
} from '@/lib/github/app'
import { missingPermissions } from '@/lib/permissions/check'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  installationId: z.number().int().positive().safe(),
  uninstall: z.boolean().optional(),
})

export async function POST(request: Request) {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const missing = await missingPermissions(user.id, ['github.disconnect'])
  if (missing.length) return NextResponse.json({ error: 'Denied', missing }, { status: 403 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const { installationId, uninstall } = parsed.data
  const { data: row, error: lookupError } = await supabase
    .from('github_installations')
    .select('id')
    .eq('installation_id', installationId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (lookupError) return NextResponse.json({ error: 'Failed to load installation' }, { status: 500 })
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { error: deleteError } = await supabase
    .from('github_installations')
    .delete()
    .eq('id', row.id)
    .eq('user_id', user.id)

  if (deleteError) return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 })
  invalidateInstallationToken(installationId)

  let uninstalled = false
  if (uninstall) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json({ error: 'Uninstall configuration is unavailable' }, { status: 500 })
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { count, error: countError } = await admin
      .from('github_installations')
      .select('id', { count: 'exact', head: true })
      .eq('installation_id', installationId)

    if (countError) return NextResponse.json({ error: 'Failed to verify installation links' }, { status: 500 })

    if (count === 0) {
      const response = await fetch(`${GITHUB_API}/app/installations/${installationId}`, {
        method: 'DELETE',
        headers: githubHeaders(createAppJwt()),
      })

      if (response.status === 204 || response.status === 404) {
        uninstalled = true
      } else if (response.status === 401) {
        return NextResponse.json({ error: 'GitHub App authentication failed' }, { status: 502 })
      } else if (!response.ok) {
        return NextResponse.json({ error: 'Failed to uninstall GitHub App' }, { status: 502 })
      }
    }
  }

  return NextResponse.json({ ok: true, uninstalled })
}
