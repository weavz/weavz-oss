import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import type { AppBindings, AppContext } from './routes/_helpers'
import type { Auth } from '@weavz/core/auth'
import { preAuthRateLimit } from '@weavz/core/billing'
import { observabilityMiddleware, withObservabilityResponseHeaders } from './lib/observability/middleware'
import { serializeError } from '@weavz/core/observability'
import { recordAuthException, recordAuthFailure } from './lib/observability/auth-failure'

// Route modules
import authRoutes from './routes/auth'
import contactRoutes from './routes/contact'
import emailPreferencesRoutes from './routes/email-preferences'
import billingRoutes from './routes/billing'
import connectionsRoutes from './routes/connections'
import connectRoutes from './routes/connect'
import integrationsRoutes from './routes/integrations'
import workspacesRoutes from './routes/workspaces'
import membersRoutes from './routes/members'
import actionsRoutes from './routes/actions'
import approvalsRoutes from './routes/approvals'
import triggersRoutes from './routes/triggers'
import partialsRoutes from './routes/partials'
import mcpRoutes from './routes/mcp'
import apiKeysRoutes from './routes/api-keys'
import activityRoutes from './routes/activity'
import adminRoutes from './routes/admin'
import endUsersRoutes from './routes/end-users'
import skillsRoutes from './routes/skills'
import browserSessionsRoutes from './routes/browser-sessions'
import computerSessionsRoutes from './routes/computer-sessions'
import localComputerDeviceRoutes from './routes/local-computer-device'
import playgroundRoutes from './routes/playground'
import templatesRoutes from './routes/templates'
import webhooksRoutes from './routes/webhooks'
import webhooksInternalRoutes from './routes/webhooks-internal'
import internalRoutes from './routes/internal'
import personalRoutes from './routes/personal'
import projectContextRoutes from './routes/project-context'

// ============================================================================
// APP
// ============================================================================

export const app = new Hono<AppBindings>()

// ── Global Middleware ────────────────────────────────────────────────────

app.use('*', observabilityMiddleware as any)
app.use('*', async (c, next) => {
  const runtime = c.get('runtime')
  const origins: string[] = [runtime.config.publicUrl]
  if (runtime.config.dashboardUrl) origins.push(runtime.config.dashboardUrl)
  return cors({
    origin: origins,
    credentials: true,
    exposeHeaders: ['X-Request-ID', 'traceparent'],
  })(c, next)
})

// ── Security Headers ────────────────────────────────────────────────────
app.use('*', async (c, next) => {
  await next()
  c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  const hostedViewer = /^\/api\/v1\/computer-sessions\/[0-9a-f-]+\/viewer$/i.test(c.req.path) && c.res.headers.get('X-Weavz-Hosted-Viewer') === '1'
  c.res.headers.delete('X-Weavz-Hosted-Viewer')
  if (hostedViewer) c.res.headers.delete('X-Frame-Options')
  else c.res.headers.set('X-Frame-Options', 'DENY')
  c.res.headers.set('X-Content-Type-Options', 'nosniff')
  const noReferrer = hostedViewer || c.res.headers.get('Referrer-Policy') === 'no-referrer'
  c.res.headers.set('Referrer-Policy', noReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin')
})

// ── Error Handler ───────────────────────────────────────────────────────

app.onError((err, c) => {
  const requestLogger = c.get('logger')
  if (err instanceof SyntaxError && err.message.includes('JSON')) {
    requestLogger?.warn('http.request.invalid_json', {
      method: c.req.method,
      path: c.req.path,
      error: serializeError(err),
    })
    return withObservabilityResponseHeaders(c as any, c.json({ error: 'Invalid JSON in request body', code: 'INVALID_JSON' }, 400))
  }
  if (err instanceof HTTPException) {
    const code = err.status === 400 && err.message.includes('path parameter')
      ? 'VALIDATION_ERROR'
      : 'HTTP_ERROR'
    return withObservabilityResponseHeaders(c as any, c.json({ error: err.message, code }, err.status as 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503))
  }
  requestLogger?.error('http.request.unhandled_error', {
    method: c.req.method,
    path: c.req.path,
    error: serializeError(err),
  })
  return withObservabilityResponseHeaders(c as any, c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500))
})

// ── Health ──────────────────────────────────────────────────────────────

app.get('/', (c) => c.json({ status: 'ok', service: 'weavz-api' }))
app.get('/health', (c) => c.json({ status: 'healthy' }))

// ── Pre-Auth IP Rate Limiting (public routes) ──────────────────────────

const ipRateLimit = preAuthRateLimit()
const publicWebhookRateLimit = preAuthRateLimit((c) => {
  const runtime = c.get('runtime')
  return runtime.config.publicWebhookRateLimitPerMinute ?? 600
})
app.use('/api/auth/*', ipRateLimit)
app.use('/api/public/contact', ipRateLimit)
app.use('/email/preferences', ipRateLimit)
app.use('/connect', ipRateLimit)
app.use('/connect/portal', ipRateLimit)
app.use('/api/v1/connect/*', ipRateLimit)
app.use('/api/v1/end-users/portal/*', ipRateLimit)
app.use('/approve/*', ipRateLimit)
app.use('/api/v1/approval-links/*', ipRateLimit)
app.use('/oauth/device', ipRateLimit)
app.use('/oauth/device/*', ipRateLimit)
app.use('/oauth/register', ipRateLimit)
app.use('/oauth/token', ipRateLimit)
app.use('/local-computer/device/*', ipRateLimit)
app.use('/api/v1/webhooks/*', publicWebhookRateLimit)
app.use('/api/v1/app-events/*', publicWebhookRateLimit)

// ── BetterAuth Handler (must be before requireOrg routes) ───────────────

app.on(['POST', 'GET'], '/api/auth/*', async (c: AppContext) => {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) {
    const response = c.json({ error: 'Auth not configured' }, 503)
    await recordAuthFailure(c.get('logger'), c.req.method, c.req.path, response)
    return response
  }
  // When proxied via CF Workers service bindings, the request URL is rewritten to
  // http://internal/... — BetterAuth needs the real public URL to handle OAuth callbacks.
  const runtime = c.get('runtime')
  const publicUrl = runtime.config.betterAuthUrl || runtime.config.publicUrl
  const reqUrl = new URL(c.req.raw.url)
  const correctUrl = `${publicUrl}${reqUrl.pathname}${reqUrl.search}`
  let response: Response
  try {
    const correctedReq = new Request(correctUrl, c.req.raw)
    response = await auth.handler(correctedReq)
  } catch (error) {
    if (error instanceof HTTPException) throw error
    recordAuthException(c.get('logger'), c.req.method, reqUrl.pathname)
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500)
  }
  await recordAuthFailure(c.get('logger'), c.req.method, reqUrl.pathname, response)
  return response
})

// ── Route Modules ───────────────────────────────────────────────────────

app.route('/', authRoutes)
app.route('/', contactRoutes)
app.route('/', emailPreferencesRoutes)
app.route('/', personalRoutes)
app.route('/', projectContextRoutes)
app.route('/', billingRoutes)
app.route('/', connectionsRoutes)
app.route('/', connectRoutes)
app.route('/', integrationsRoutes)
app.route('/', workspacesRoutes)
app.route('/', membersRoutes)
app.route('/', actionsRoutes)
app.route('/', approvalsRoutes)
app.route('/', triggersRoutes)
app.route('/', partialsRoutes)
app.route('/', mcpRoutes)
app.route('/', apiKeysRoutes)
app.route('/', activityRoutes)
app.route('/', endUsersRoutes)
app.route('/', skillsRoutes)
app.route('/', browserSessionsRoutes)
app.route('/', computerSessionsRoutes)
app.route('/', localComputerDeviceRoutes)
app.route('/', adminRoutes)
app.route('/', playgroundRoutes)
app.route('/', templatesRoutes)
app.route('/', webhooksRoutes)
app.route('/', webhooksInternalRoutes)
app.route('/', internalRoutes)
