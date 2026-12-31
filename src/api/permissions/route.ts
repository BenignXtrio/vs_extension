import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { PERMISSIONS, isPermission } from '@/lib/permissions/catalog'
import { getGrants, grant, revoke } from '@/lib/permissions/store'

export async function GET() {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const granted = await getGrants(user.id)
  return NextResponse.json({
    permissions: Object.entries(PERMISSIONS).map(([id, label]) => ({
      id,
      label,
      granted: isPermission(id) && granted.has(id),
    })),
  })
}

export async function POST(request: NextRequest) {
  const baseUrl = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL
  if (!baseUrl || request.headers.get('origin') !== new URL(baseUrl).origin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = z.object({
    permission: z.string(),
    granted: z.boolean(),
  }).safeParse(await request.json().catch(() => null))
  if (!body.success || !isPermission(body.data.permission)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  if (body.data.granted) {
    await grant(user.id, [body.data.permission])
  } else {
    await revoke(user.id, body.data.permission)
  }
  return NextResponse.json({ success: true })
}
