import { NextResponse } from 'next/server'
import { createServerClient_ } from '@/app/lib/supabase-server'

export async function GET() {
  const supabase = await createServerClient_()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data, error } = await supabase.from('slack_connections').select('id, team_name').eq('user_id', user.id)
  if (error) return NextResponse.json({ error: 'Failed to load connections' }, { status: 500 })
  return NextResponse.json({ connections: data || [] })
}