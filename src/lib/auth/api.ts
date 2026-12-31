import 'server-only'

import { NextRequest, NextResponse } from 'next/server'
import type { z } from 'zod'
import { env } from '../env'
import { getAuthState } from './session'

export const json = (body: object, status = 200) =>
  NextResponse.json(body, { status })

export const tooMany = () =>
  json({ error: 'Too many attempts. Please try again later.' }, 429)

export function sameOrigin(request: NextRequest): boolean {
  return request.headers.get('origin') === new URL(env('NEXT_PUBLIC_APP_URL')).origin
}

export async function readBody<S extends z.ZodTypeAny>(
  request: NextRequest,
  schema: S,
): Promise<
  | { data: z.infer<S> }
  | { response: NextResponse }
> {
  if (!sameOrigin(request)) {
    return { response: json({ error: 'Forbidden' }, 403) }
  }
  const parsed = schema.safeParse(await request.json().catch(() => null))
  return parsed.success
    ? { data: parsed.data }
    : { response: json({ error: 'Invalid input' }, 400) }
}

export async function signedIn() {
  const state = await getAuthState()
  if (state.status === 'ok') return { user: state }
  return {
    response: state.status === 'mfa-required'
      ? json({ error: 'Two-factor code required', mfaRequired: true }, 403)
      : json({ error: 'Unauthorized' }, 401),
  }
}

export function recentlySignedIn(lastSignInAt?: string): boolean {
  return !!lastSignInAt &&
    Date.now() - new Date(lastSignInAt).getTime() < 10 * 60 * 1000
}
