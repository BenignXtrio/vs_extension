import { NextRequest, NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'
import { runTool } from '@/lib/tools/run'

export const runtime = 'nodejs'
export const maxDuration = 300

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  const baseUrl = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL
  if (
    !baseUrl ||
    request.headers.get('origin') !== new URL(baseUrl).origin
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const result = await runTool(
    user.id,
    (await params).name,
    body?.input,
    typeof body?.approval === 'string' ? body.approval : undefined,
  )
  const status =
    result.status === 'denied'
      ? 403
      : result.status === 'error'
        ? result.code
        : 200
  return NextResponse.json(result, { status })
}
