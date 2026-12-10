import { Hono } from 'hono'
import { cors } from 'hono/cors'

interface Env {
  INTEGRATION_WORKER: Fetcher
  EXECUTION_WORKER: Fetcher
  ALLOWED_ORIGINS: string
}

const app = new Hono<{ Bindings: Env }>()

const TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/

function randomHex(bytes: number): string {
  const values = new Uint8Array(bytes)
  crypto.getRandomValues(values)
  return Array.from(values, byte => byte.toString(16).padStart(2, '0')).join('')
}

function nonZeroRandomHex(bytes: number): string {
  let value = randomHex(bytes)
  while (/^0+$/.test(value)) value = randomHex(bytes)
  return value
}

function gatewayRequestId(headers: Headers): string {
  const incoming = headers.get('x-request-id') || headers.get('cf-ray')
  if (incoming && /^[a-zA-Z0-9._:-]{8,128}$/.test(incoming)) return incoming
  return crypto.randomUUID()
}

function gatewayTraceparent(headers: Headers): string {
  const incoming = headers.get('traceparent')
  if (incoming && TRACEPARENT_RE.test(incoming)) {
    const [, traceId, spanId] = incoming.split('-')
    if (!/^0+$/.test(traceId) && !/^0+$/.test(spanId)) return incoming
  }
  return `00-${nonZeroRandomHex(16)}-${nonZeroRandomHex(8)}-00`
}

function gatewayHeaders(c: any, source: HeadersInit): Headers {
  const headers = new Headers(source)
  const observability = c._observability as { requestId: string; traceparent: string } | undefined
  if (observability) {
    headers.set('X-Request-ID', observability.requestId)
    headers.set('traceparent', observability.traceparent)
  }
  return headers
}

// Clone request BEFORE any middleware to preserve body stream for proxying.
// Hono's middleware chain can lock the ReadableStream, so we capture a clean
// copy up front for forwarding to service bindings.
app.use('*', async (c, next) => {
  ;(c as any)._proxyClone = c.req.raw.clone()
  return next()
})

app.use('*', async (c, next) => {
  const requestId = gatewayRequestId(c.req.raw.headers)
  const traceparent = gatewayTraceparent(c.req.raw.headers)
  ;(c as any)._observability = { requestId, traceparent }
  await next()
  c.res.headers.set('X-Request-ID', requestId)
  c.res.headers.set('traceparent', traceparent)
})

// CORS — validate origin against allowlist
app.use('*', async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  return cors({
    origin: allowed,
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Service-Key', 'X-Org-ID', 'X-Source', 'X-Weavz-Source', 'X-Requested-With', 'X-Request-ID', 'traceparent', 'Cookie'],
    exposeHeaders: ['X-Request-ID', 'traceparent'],
    maxAge: 86400,
  })(c, next)
})

// Security headers
app.use('*', async (c, next) => {
  await next()
  c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  c.res.headers.set('X-Frame-Options', 'DENY')
  c.res.headers.set('X-Content-Type-Options', 'nosniff')
  // Preserve stricter policy on signed links and hosted viewers. Never allow
  // an upstream response to weaken the gateway's default policy.
  const noReferrer = c.res.headers.get('Referrer-Policy') === 'no-referrer'
  c.res.headers.set('Referrer-Policy', noReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin')
})

// Gateway-specific health (for internal monitoring)
app.get('/gateway/health', (c) => c.json({
  status: 'ok',
  worker: 'api-gateway',
  services: { integration: !!c.env.INTEGRATION_WORKER, execution: !!c.env.EXECUTION_WORKER },
}))

// Health check — proxy to execution worker for consistent API response
app.get('/health', proxyToExecution)

// ── Integration Worker routes (metadata only, no auth needed) ──

// List integrations OR single lookup via ?name=X query param
app.get('/api/v1/integrations', async (c) => {
  try {
    const url = new URL(c.req.url)
    return await c.env.INTEGRATION_WORKER.fetch(
      new Request(`http://internal/internal/integrations${url.search}`, { headers: gatewayHeaders(c, c.req.raw.headers) })
    )
  } catch {
    return c.json({ error: 'Service temporarily unavailable', code: 'SERVICE_UNAVAILABLE' }, 503)
  }
})

// Single integration metadata by path param (except oauth-status → Execution)
app.get('/api/v1/integrations/:name', async (c) => {
  const name = c.req.param('name')
  if (name === 'oauth-status') return proxyToExecution(c)
  try {
    return await c.env.INTEGRATION_WORKER.fetch(
      new Request(`http://internal/internal/integrations/${name}/metadata`, { headers: gatewayHeaders(c, c.req.raw.headers) })
    )
  } catch {
    return c.json({ error: 'Service temporarily unavailable', code: 'SERVICE_UNAVAILABLE' }, 503)
  }
})

// ── Execution Worker routes (auth + DB required) ──

// Property resolution needs auth + connection decryption → Execution Worker
app.post('/api/v1/integrations/:name/properties/:type', proxyToExecution)

// Everything else → Execution Worker
app.all('*', proxyToExecution)

async function proxyToExecution(c: any): Promise<Response> {
  try {
    const url = new URL(c.req.url)
    const newUrl = `http://internal${url.pathname}${url.search}`
    // Use the pre-cloned request to guarantee an unconsumed body stream.
    const cloned = (c as any)._proxyClone as Request

    if (['GET', 'HEAD'].includes(c.req.method)) {
      // BetterAuth OAuth callbacks return 302s that must reach the browser —
      // prevent service binding from following redirects so they pass through.
      return await c.env.EXECUTION_WORKER.fetch(
        new Request(newUrl, { headers: gatewayHeaders(c, cloned.headers), redirect: 'manual' })
      )
    }

    // For POST/PUT/PATCH/DELETE: explicitly read body from clone and forward it.
    // Using `new Request(newUrl, cloned)` can silently lose the body in CF Workers
    // service bindings when the cloned Request's body stream hasn't been consumed.
    const body = await cloned.arrayBuffer()
    return await c.env.EXECUTION_WORKER.fetch(
      new Request(newUrl, {
        method: cloned.method,
        headers: gatewayHeaders(c, cloned.headers),
        body,
        redirect: 'manual',
      })
    )
  } catch {
    return c.json({ error: 'Service temporarily unavailable', code: 'SERVICE_UNAVAILABLE' }, 503)
  }
}

export default app
