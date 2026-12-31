import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { env } from '../env'

export const admin = () =>
  createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
