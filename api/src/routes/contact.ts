import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { AppBindings } from './_helpers'
import { contactRequestEmail, sendEmail } from '@weavz/core/auth'

const route = new Hono<AppBindings>()
const inputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.email().max(254),
  subject: z.string().trim().min(1).max(160),
  message: z.string().trim().min(1).max(10_000),
}).strict()
route.use('/api/public/contact', bodyLimit({ maxSize: 24 * 1024, onError: c => c.json({ error: 'Message is too large' }, 413) }))
route.post('/api/public/contact', async c => {
  c.header('Cache-Control', 'no-store')
  const { config, cache } = c.get('runtime')
  const allowed = ['https://weavz.io', 'https://www.weavz.io', config.publicUrl, config.dashboardUrl]
  if (!allowed.includes(c.req.header('Origin'))) return c.json({ error: 'Use the contact form on weavz.io' }, 403)
  const parsed = inputSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ error: 'Enter your name, email, subject and message' }, 400)
  // Public form messages only reach our team, never an attacker-chosen recipient.
  const ip = c.req.header('CF-Connecting-IP') || 'unknown'
  const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))
  const ipKey = Array.from(new Uint8Array(keyBytes), b => b.toString(16).padStart(2, '0')).join('')
  const bucket = Math.floor(Date.now() / 600_000)
  const count = await cache.incr(`contact:${ipKey}:${bucket}`)
  if (count > 3) { c.header('Retry-After', '600'); return c.json({ error: 'Please wait a few minutes before sending another message' }, 429) }
  const email = contactRequestEmail(parsed.data)
  try {
    await sendEmail(config.emailProvider, { to: 'hello@weavz.io', ...email }, { from: config.emailFrom, replyTo: parsed.data.email, requireConfigured: true })
  } catch { return c.json({ error: 'We could not send your message. Please email hello@weavz.io directly.' }, 503) }
  return c.json({ success: true })
})
export default route
