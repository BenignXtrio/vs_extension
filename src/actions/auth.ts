'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { audit, allowed } from '@/lib/auth/guard'
import { safeNext } from '@/lib/auth/safe-next'
import { requireUser } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'

export type FormState = { message?: string; error?: string } | null

const emailSchema = z.string().trim().toLowerCase().email()
const passwordSchema = z.string().min(12).max(72)
const field = (form: FormData, name: string) => String(form.get(name) ?? '')
const TOO_MANY = { error: 'Too many attempts. Please try again later.' }
const CHECK_INBOX = { message: 'If that address can be used, we sent you an email.' }
const captcha = (form: FormData) =>
  field(form, 'captchaToken') || undefined

export async function signUpAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const input = z.object({
    email: emailSchema,
    password: passwordSchema,
    name: z.string().trim().min(2).max(80),
  }).safeParse(Object.fromEntries(form))
  if (!input.success) {
    return { error: 'Check your name, email and password (at least 12 characters).' }
  }
  if (!(await allowed('signup', input.data.email, 3))) return TOO_MANY

  const supabase = await createClient()
  const { error } = await supabase.auth.signUp({
    email: input.data.email,
    password: input.data.password,
    options: {
      data: { full_name: input.data.name },
      captchaToken: captcha(form),
    },
  })
  await audit('signup', error ? 'failure' : 'success')
  return CHECK_INBOX
}

export async function signInAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const address = emailSchema.safeParse(field(form, 'email'))
  if (!address.success) return { error: 'Invalid email or password.' }
  if (!(await allowed('login', address.data))) return TOO_MANY

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({
    email: address.data,
    password: field(form, 'password'),
    options: { captchaToken: captcha(form) },
  })
  await audit('login', error ? 'failure' : 'success', data.user?.id)
  if (error) return { error: 'Invalid email or password.' }

  const aal = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  const next = safeNext(field(form, 'redirect'))
  if (aal.data?.nextLevel === 'aal2') {
    redirect(`/auth/verify-2fa?redirect=${encodeURIComponent(next)}`)
  }
  redirect(next)
}

export async function magicLinkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const address = emailSchema.safeParse(field(form, 'email'))
  if (!address.success) return { error: 'Enter a valid email address.' }
  if (!(await allowed('magic_link', address.data, 3))) return TOO_MANY

  const supabase = await createClient()
  await supabase.auth.signInWithOtp({
    email: address.data,
    options: {
      shouldCreateUser: false,
      captchaToken: captcha(form),
    },
  })
  return CHECK_INBOX
}

export async function oauthAction(form: FormData): Promise<void> {
  const provider = z.enum(['google', 'github']).parse(field(form, 'provider'))
  const next = safeNext(field(form, 'redirect'))
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${env('NEXT_PUBLIC_APP_URL')}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  })
  if (error) redirect('/auth/login?error=oauth')
  redirect(data.url)
}

export async function forgotPasswordAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const address = emailSchema.safeParse(field(form, 'email'))
  if (!address.success) return { error: 'Enter a valid email address.' }
  if (!(await allowed('forgot', address.data, 3))) return TOO_MANY

  const supabase = await createClient()
  await supabase.auth.resetPasswordForEmail(address.data, {
    captchaToken: captcha(form),
  })
  return CHECK_INBOX
}

export async function updatePasswordAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const user = await requireUser()
  const nextPassword = passwordSchema.safeParse(field(form, 'password'))
  if (!nextPassword.success) return { error: 'Use at least 12 characters.' }
  if (!(await allowed('password', user.userId))) return TOO_MANY

  const supabase = await createClient()
  const { error } = await supabase.auth.updateUser({ password: nextPassword.data })
  await audit('password_changed', error ? 'failure' : 'success', user.userId)
  if (error) {
    return { error: 'Could not change the password. You may need to sign in again.' }
  }
  await supabase.auth.signOut({ scope: 'others' })
  return { message: 'Password changed. Other devices were signed out.' }
}
