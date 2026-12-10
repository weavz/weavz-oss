import { Hono } from 'hono'
import { z } from 'zod'
import { and, eq, gt, sql } from 'drizzle-orm'
import { emailPreferences, sessions } from '@weavz/core/db'
import { type AppBindings, type AppContext, errorResponse } from './_helpers'
import { requireSessionSameOrigin } from '../lib/connections/session-authority'
import { recordEmailActivity } from '@weavz/core/auth'
import { remindersAvailable, verifyPreferenceToken } from '../lib/product-emails'

const route = new Hono<AppBindings>()

async function sessionUser(c: AppContext): Promise<string | null> {
  const auth = c.get('auth')
  if (!auth || c.req.header('Authorization')) return null
  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return null
  const [current] = await c.get('runtime').db.select({ userId: sessions.userId }).from(sessions).where(and(
    eq(sessions.id, session.session.id), eq(sessions.userId, session.user.id), gt(sessions.expiresAt, new Date()),
  )).limit(1)
  if (current) recordEmailActivity(c.get('runtime'), { userId: current.userId })
  return current?.userId ?? null
}

route.get('/api/v1/personal/email-preferences', async c => {
  c.header('Cache-Control', 'private, no-store')
  const userId = await sessionUser(c)
  if (!userId) return errorResponse(c, 401, 'Sign in to manage your emails', 'SESSION_REQUIRED')
  const [preference] = await c.get('runtime').db.select().from(emailPreferences).where(eq(emailPreferences.userId, userId)).limit(1)
  return c.json({ workspaceNotifications: preference?.workspaceNotifications ?? true, setupReminders: preference?.setupReminders ?? false, remindersAvailable: (remindersAvailable(c.get('runtime').config) && !c.get('runtime').config.reminderEmailRecipientAllowlist?.length) })
})

route.put('/api/v1/personal/email-preferences', async c => {
  c.header('Cache-Control', 'private, no-store')
  const userId = await sessionUser(c)
  if (!userId) return errorResponse(c, 401, 'Sign in to manage your emails', 'SESSION_REQUIRED')
  const csrf = requireSessionSameOrigin(c)
  if (csrf) return csrf
  const parsed = z.object({ workspaceNotifications: z.boolean().optional(), setupReminders: z.boolean().optional() }).strict().refine(value => Object.keys(value).length > 0).safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return errorResponse(c, 400, 'Choose your email preference', 'VALIDATION_ERROR')
  const available = (remindersAvailable(c.get('runtime').config) && !c.get('runtime').config.reminderEmailRecipientAllowlist?.length)
  if (parsed.data.setupReminders === true && !available) return errorResponse(c, 409, 'Setup reminders are not available yet. Try again later.', 'REMINDERS_UNAVAILABLE')
  const now = new Date()
  const consent = parsed.data.setupReminders === undefined ? {} : {
    remindersConsentedAt: parsed.data.setupReminders ? sql`case when ${emailPreferences.setupReminders} = true and ${emailPreferences.remindersConsentedAt} is not null then ${emailPreferences.remindersConsentedAt} else ${now.toISOString()}::timestamp end` : null,
    ...(parsed.data.setupReminders ? { lastActiveAt: sql`greatest(${emailPreferences.lastActiveAt}, ${now.toISOString()}::timestamp)` } : {}),
  }
  const [saved] = await c.get('runtime').db.insert(emailPreferences).values({ userId, ...parsed.data, remindersConsentedAt: parsed.data.setupReminders ? now : null, lastActiveAt: now })
    .onConflictDoUpdate({ target: emailPreferences.userId, set: { ...parsed.data, ...consent, updatedAt: now } }).returning()
  return c.json({ workspaceNotifications: saved.workspaceNotifications, setupReminders: saved.setupReminders, remindersAvailable: available })
})

async function tokenPreference(c: AppContext) {
  const secret = c.get('runtime').config.betterAuthSecret
  const id = c.req.query('id') || ''
  const channel = c.req.query('channel') || 'workspace'
  if (channel !== 'workspace' && channel !== 'reminders') return null
  if (!secret || !await verifyPreferenceToken(id, c.req.query('signature') || '', secret, channel)) return null
  return (await c.get('runtime').db.select({ userId: emailPreferences.userId }).from(emailPreferences).where(eq(emailPreferences.publicId, id)).limit(1))[0] ?? null
}

function page(c: AppContext, title: string, content: string, status: 200 | 404 = 200) {
  c.header('Cache-Control', 'private, no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https://weavz.io; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
  return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Weavz</title><body style="margin:0;background:#0b0a08;color:#f8f1ea;font-family:Arial,sans-serif;padding:64px 24px"><main style="max-width:460px;margin:auto;background:#1c100a;padding:32px;border:1px solid #3a281d;border-radius:8px"><p style="font-size:22px;font-weight:bold"><img src="https://weavz.io/icon-512.png" alt="" width="32" height="32" style="vertical-align:middle;margin-right:12px">Weavz</p><h1 style="font-weight:700;font-size:24px">${title}</h1>${content}<p style="color:#d7d0c8;font-size:14px;line-height:1.6">Account verification, security and billing emails are separate. You can change workspace notifications and setup reminders separately in your dashboard settings.</p></main></body></html>`, status)
}

route.get('/email/preferences', async c => {
  if (!await tokenPreference(c)) return page(c, 'This link is unavailable', '<p>Open your dashboard settings to manage emails.</p>', 404)
  // GET is deliberately read-only: mail security scanners follow links.
  const label = c.req.query('channel') === 'reminders' ? 'setup reminders' : 'MCP Workspace notifications'
  return page(c, 'Your email preferences', `<p style="line-height:1.7">Stop ${label} for your account?</p><form method="post"><button type="submit" name="action" value="unsubscribe" style="padding:14px 20px;border:0;border-radius:4px;background:#d0804f;color:#1c100a;font-size:15px;cursor:pointer">Stop these emails</button></form>`)
})

route.post('/email/preferences', async c => {
  const preference = await tokenPreference(c)
  if (!preference) return page(c, 'This link is unavailable', '<p>Open your dashboard settings to manage emails.</p>', 404)
  const body = await c.req.parseBody()
  if (body.action !== 'unsubscribe' && body['List-Unsubscribe'] !== 'One-Click') return c.text('Invalid request', 400)
  const reminders = c.req.query('channel') === 'reminders'
  await c.get('runtime').db.update(emailPreferences).set({ ...(reminders ? { setupReminders: false, remindersConsentedAt: null } : { workspaceNotifications: false }), updatedAt: new Date() }).where(eq(emailPreferences.userId, preference.userId))
  return page(c, 'You’re unsubscribed', `<p style="line-height:1.7">${reminders ? 'Setup reminders' : 'MCP Workspace notifications'} are now off.</p>`)
})

export default route
