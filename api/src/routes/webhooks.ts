import { Hono } from 'hono'
import { triggerSources } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import { processAppEvent } from '../lib/app-events/app-event-routing'
import { addWebhookJob } from '../lib/queue/queues'
import { observabilityPayload } from '../lib/observability/propagation'
import { processWebhookJob } from '../node/workers/processors/webhook'
import type { AppBindings, AppContext } from './_helpers'
import { requiredParam } from './_helpers'

const route = new Hono<AppBindings>()
const GITHUB_MARKETPLACE_DELIVERY_TTL_SECONDS = 60 * 60 * 24 * 30

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return bytesToHex(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)))
}

function constantTimeEqual(a: string, b: string): boolean {
  const maxLength = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < maxLength; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  }
  return diff === 0
}

async function verifyGitHubSignature(secret: string, rawBody: string, signatureHeader?: string): Promise<boolean> {
  if (!signatureHeader?.startsWith('sha256=')) return false
  const provided = signatureHeader.slice('sha256='.length).toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(provided)) return false
  const expected = await hmacSha256Hex(secret, rawBody)
  return constantTimeEqual(provided, expected)
}

function parseGitHubMarketplacePayload(contentType: string, rawBody: string): Record<string, unknown> {
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(rawBody)
    const payload = params.get('payload')
    if (payload) return JSON.parse(payload) as Record<string, unknown>
    return Object.fromEntries(params.entries())
  }
  if (!rawBody.trim()) return {}
  return JSON.parse(rawBody) as Record<string, unknown>
}

// ── App Events — org-specific webhook endpoint (custom OAuth apps) ──────
// Events sent to /api/v1/app-events/:integrationName/:orgId skip platform-level
// signing verification and instead verify only with the org's DB signing secret.

route.all('/api/v1/app-events/:integrationName/:orgId', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const integrationName = requiredParam(c, 'integrationName')
  const orgId = requiredParam(c, 'orgId')

  const headers: Record<string, string> = {}
  c.req.raw.headers.forEach((v, k) => { headers[k] = v })

  const queryParams: Record<string, string> = {}
  const url = new URL(c.req.url)
  url.searchParams.forEach((v, k) => { queryParams[k] = v })

  const rawBody = await c.req.text()
  let body: unknown
  const contentType = c.req.header('content-type') || ''

  if (contentType.includes('application/json')) {
    try { body = JSON.parse(rawBody) } catch { body = {} }
  } else if (contentType.includes('application/x-www-form-urlencoded')) {
    body = Object.fromEntries(new URLSearchParams(rawBody).entries())
  } else {
    body = rawBody
  }

  const result = await processAppEvent(runtime, db, {
    integrationName,
    payload: { headers, body, rawBody, method: c.req.method, queryParams },
    publicUrl: config.publicUrl,
    orgId,
    observability: observabilityPayload(c.get('observability')),
  })

  // Process webhook jobs inline
  if (result.inlineJobs && result.inlineJobs.length > 0) {
    const processJobs = async () => {
      for (const job of result.inlineJobs!) {
        try { await processWebhookJob(job, runtime) }
        catch (error) { console.error(`[AppEvent] Inline processing error:`, error) }
      }
    }
    const execCtx = 'executionCtx' in c
      ? (c as unknown as { executionCtx?: { waitUntil?: (p: Promise<void>) => void } }).executionCtx
      : undefined
    if (execCtx?.waitUntil) {
      execCtx.waitUntil(processJobs())
    } else {
      processJobs().catch(e => console.error('[AppEvent] Background processing error:', e))
    }
  }

  if (result.reply) {
    const response = c.json(result.reply.body, result.reply.status as 200 | 400 | 401)
    for (const [key, value] of Object.entries(result.reply.headers)) {
      response.headers.set(key, value)
    }
    return response
  }

  return c.json({ ok: true })
})

// ── App Events — platform-level webhook endpoint ────────────────────────

route.all('/api/v1/app-events/:integrationName', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const integrationName = requiredParam(c, 'integrationName')

  const headers: Record<string, string> = {}
  c.req.raw.headers.forEach((v, k) => { headers[k] = v })

  const queryParams: Record<string, string> = {}
  const url = new URL(c.req.url)
  url.searchParams.forEach((v, k) => { queryParams[k] = v })

  // Capture raw request text BEFORE parsing to preserve original bytes for HMAC signature verification
  const rawBody = await c.req.text()
  let body: unknown
  const contentType = c.req.header('content-type') || ''

  if (contentType.includes('application/json')) {
    try { body = JSON.parse(rawBody) } catch { body = {} }
  } else if (contentType.includes('application/x-www-form-urlencoded')) {
    body = Object.fromEntries(new URLSearchParams(rawBody).entries())
  } else {
    body = rawBody
  }

  const result = await processAppEvent(runtime, db, {
    integrationName,
    payload: { headers, body, rawBody, method: c.req.method, queryParams },
    publicUrl: config.publicUrl,
    observability: observabilityPayload(c.get('observability')),
  })

  // Process webhook jobs inline
  if (result.inlineJobs && result.inlineJobs.length > 0) {
    const processJobs = async () => {
      for (const job of result.inlineJobs!) {
        try { await processWebhookJob(job, runtime) }
        catch (error) { console.error(`[AppEvent] Inline processing error:`, error) }
      }
    }
    // Use waitUntil if available (CF Workers), otherwise fire-and-forget
    const execCtx = 'executionCtx' in c
      ? (c as unknown as { executionCtx?: { waitUntil?: (p: Promise<void>) => void } }).executionCtx
      : undefined
    if (execCtx?.waitUntil) {
      execCtx.waitUntil(processJobs())
    } else {
      processJobs().catch(e => console.error('[AppEvent] Background processing error:', e))
    }
  }

  if (result.reply) {
    const response = c.json(result.reply.body, result.reply.status as 200 | 400 | 401)
    for (const [key, value] of Object.entries(result.reply.headers)) {
      response.headers.set(key, value)
    }
    return response
  }

  return c.json({ ok: true })
})

// ── GitHub Marketplace webhook ─────────────────────────────────────────

route.post('/api/v1/webhooks/github-marketplace', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const logger = c.get('logger')
  const secret = runtime.config.githubMarketplaceWebhookSecret
  if (!secret) {
    logger?.error('github_marketplace.webhook.missing_secret', {})
    return c.json({ error: 'Webhook not configured', code: 'WEBHOOK_NOT_CONFIGURED' }, 503)
  }

  const rawBody = await c.req.text()
  const event = c.req.header('x-github-event') || ''
  const deliveryId = c.req.header('x-github-delivery') || ''
  const signature = c.req.header('x-hub-signature-256') || ''

  if (!event || !deliveryId) {
    return c.json({ error: 'Missing GitHub webhook headers', code: 'INVALID_WEBHOOK_HEADERS' }, 400)
  }

  const verified = await verifyGitHubSignature(secret, rawBody, signature)
  if (!verified) {
    logger?.warn('github_marketplace.webhook.invalid_signature', { event, deliveryId })
    return c.json({ error: 'Invalid signature', code: 'INVALID_SIGNATURE' }, 401)
  }

  let payload: Record<string, unknown>
  try {
    payload = parseGitHubMarketplacePayload(c.req.header('content-type') || '', rawBody)
  } catch {
    return c.json({ error: 'Invalid GitHub webhook payload', code: 'INVALID_PAYLOAD' }, 400)
  }

  const deliveryKey = `github-marketplace:webhook:${deliveryId}`
  const firstDelivery = await runtime.cache.setNx(deliveryKey, '1', GITHUB_MARKETPLACE_DELIVERY_TTL_SECONDS)
  if (!firstDelivery) {
    return c.json({ ok: true, duplicate: true, event, deliveryId })
  }

  const action = typeof payload.action === 'string' ? payload.action : undefined
  const marketplacePurchase = payload.marketplace_purchase && typeof payload.marketplace_purchase === 'object'
    ? payload.marketplace_purchase as Record<string, unknown>
    : undefined
  const account = marketplacePurchase?.account && typeof marketplacePurchase.account === 'object'
    ? marketplacePurchase.account as Record<string, unknown>
    : undefined

  logger?.info('github_marketplace.webhook.received', {
    event,
    deliveryId,
    action,
    accountId: typeof account?.id === 'number' || typeof account?.id === 'string' ? String(account.id) : undefined,
  })

  return c.json({ ok: true, event, deliveryId, action })
})

// ── Per-trigger Webhook URLs ────────────────────────────────────────────

route.all('/api/v1/webhooks/*', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const path = c.req.path.replace('/api/v1/webhooks/', '')

  const [source] = await db.select().from(triggerSources)
    .where(eq(triggerSources.webhookPath, path))
    .limit(1)

  if (!source) return c.json({ error: 'Webhook not found' }, 404)

  const body = await c.req.json().catch(() => ({}))
  const headers: Record<string, string> = {}
  c.req.raw.headers.forEach((v, k) => { headers[k] = v })

  const queryParams: Record<string, string> = {}
  const url = new URL(c.req.url)
  url.searchParams.forEach((v, k) => { queryParams[k] = v })

  // Handle common handshakes (e.g. Slack url_verification)
  if ((body as Record<string, unknown>)?.type === 'url_verification' && (body as Record<string, unknown>)?.challenge) {
    return c.json({ challenge: (body as Record<string, unknown>).challenge })
  }

  const observability = c.get('observability')
  const httpRequestId = observability?.requestId || crypto.randomUUID()

  await addWebhookJob(runtime, {
    orgId: source.orgId,
    triggerSourceId: source.id,
    payload: { body, headers, queryParams },
    saveSampleData: false,
    httpRequestId,
    observability: observabilityPayload(observability),
  })

  return c.json({ success: true, message: 'Webhook received', requestId: httpRequestId })
})

export default route
