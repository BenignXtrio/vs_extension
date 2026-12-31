import { json, signedIn } from '@/lib/auth/api'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await signedIn()
  if ('response' in auth) return auth.response
  return json({
    user: {
      id: auth.user.userId,
      email: auth.user.email,
    },
  })
}
