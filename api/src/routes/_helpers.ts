import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { isApiHttpException } from '../lib/http-exception'
import { z, type ZodError } from 'zod'
import type { Runtime } from '@weavz/core/providers'
import { createAuthMiddleware, type Auth, type AuthContext } from '@weavz/core/auth'
import { checkRateLimit, getOrgPlan, getPlanLimits, isBillingEnforced } from '@weavz/core/billing'
import type { Logger, ObservabilityContext } from '@weavz/core/observability'
import { recordOperationSpan } from '../lib/observability/spans'

// ============================================================================
// SHARED TYPES
// ============================================================================

export type Variables = {
  orgId: string
  userId?: string
  runtime: Runtime
  auth?: Auth
  authContext?: AuthContext
  observability?: ObservabilityContext
  logger?: Logger
}

export type AppBindings = { Variables: Variables }
export type AppContext = Context<AppBindings>

// ============================================================================
// MIDDLEWARE
// ============================================================================

const requireAuth = createAuthMiddleware()

async function runRateLimit(c: Context, next: () => Promise<void>) {
  const runtime = c.get('runtime') as Runtime | undefined
  const observability = c.get('observability') as ObservabilityContext | undefined
  const logger = c.get('logger') as Logger | undefined
  const authContext = c.get('authContext') as AuthContext | undefined
  const startedAt = Date.now()

  if (!runtime || !isBillingEnforced(runtime.config)) {
    return next()
  }

  const orgId = c.get('orgId') as string | undefined
  if (!orgId) {
    return next()
  }

  let plan: Awaited<ReturnType<typeof getOrgPlan>> | undefined
  try {
    // Keep authenticated dashboard reads and human decisions available when an
    // agent consumes the organization's API budget. Execution/mutation requests
    // still use the plan limit. Identity comes from verified auth, never headers.
    const dashboardControl = authContext?.authMethod === 'session' && !!authContext.userId && (
      c.req.method === 'GET' || c.req.method === 'HEAD' || (
        c.req.method === 'POST' && /^\/api\/v1\/approvals\/[^/]+\/(approve|reject|cancel)$/.test(c.req.path)
      )
    )
    if (!dashboardControl) plan = await getOrgPlan(runtime.db, runtime.cache, orgId)
    const limit = dashboardControl ? 600 : getPlanLimits(plan!).rateLimit
    const bucket = dashboardControl ? `dashboard:${JSON.stringify([orgId, authContext!.userId])}` : orgId
    const result = await checkRateLimit(runtime.cache, bucket, limit, runtime.rateLimiter)

    c.header('X-RateLimit-Limit', String(result.limit))
    if (result.remaining !== undefined) c.header('X-RateLimit-Remaining', String(result.remaining))
    c.header('X-RateLimit-Reset', String(result.resetAt))

    recordOperationSpan({
      runtime,
      context: observability,
      logger,
      name: 'weavz.rate_limit.check',
      startedAt,
      statusCode: result.allowed ? 200 : 429,
      attributes: {
        'org.id': orgId,
        'auth.method': authContext?.authMethod,
        'billing.plan': plan,
        'rate_limit.allowed': result.allowed,
        'rate_limit.scope': dashboardControl ? 'dashboard_user' : 'organization',
        'rate_limit.limit': result.limit,
        'rate_limit.remaining': result.remaining,
        'rate_limit.reset_at': result.resetAt,
        'http.status_code': result.allowed ? 200 : 429,
      },
    })

    if (!result.allowed) {
      c.header('Retry-After', String(Math.max(1, result.resetAt - Math.floor(Date.now() / 1000))))
      return c.json(
        {
          error: 'Rate limit exceeded',
          code: 'RATE_LIMITED',
          details: {
            limit: result.limit,
            resetAt: result.resetAt,
            plan,
          },
        },
        429,
      )
    }

    return next()
  } catch (error) {
    recordOperationSpan({
      runtime,
      context: observability,
      logger,
      name: 'weavz.rate_limit.check',
      startedAt,
      error,
      attributes: {
        'org.id': orgId,
        'auth.method': authContext?.authMethod,
        'billing.plan': plan ?? 'unknown',
      },
    })
    throw error
  }
}

// requireOrg: auth + rate limiting. Rate limit runs after auth sets orgId.
// Inner callback returns Response|void (rate limiter 429) but Hono's Next type is () => Promise<void>.
// We must return (not just await) so Hono uses the response. The cast is safe.
export const requireOrg = async (c: Context, next: () => Promise<void>) => {
  const runtime = c.get('runtime') as Runtime | undefined
  const observability = c.get('observability') as ObservabilityContext | undefined
  const logger = c.get('logger') as Logger | undefined
  const authStartedAt = Date.now()

  try {
    return requireAuth(c, (async () => {
      const authContext = c.get('authContext') as AuthContext | undefined
      if (runtime) {
        recordOperationSpan({
          runtime,
          context: observability,
          logger,
          name: 'weavz.auth.resolve_org',
          startedAt: authStartedAt,
          statusCode: 200,
          attributes: {
            'org.id': authContext?.orgId,
            'user.id': authContext?.userId,
            'auth.method': authContext?.authMethod,
            'auth.result': 'success',
            'http.status_code': 200,
          },
        })
      }

      if (authContext?.authMethod === 'mcp_bearer') {
        if (c.req.path === '/api/v1/files') {
          return runRateLimit(c, next)
        }
        return errorResponse(
          c,
          403,
          'MCP access tokens are only valid for /mcp/* protocol endpoints',
          'AUTH_SCOPE_DENIED'
        )
      }

      const path = c.req.path
      if (path.startsWith('/api/v1/webhooks/') || path.startsWith('/api/v1/app-events/')) {
        return next()
      }
      return runRateLimit(c, next)
    }) as unknown as () => Promise<void>)
  } catch (error) {
    const statusCode = isApiHttpException(error) ? error.status : 500
    if (runtime) {
      recordOperationSpan({
        runtime,
        context: observability,
        logger,
        name: 'weavz.auth.resolve_org',
        startedAt: authStartedAt,
        statusCode,
        error,
        attributes: {
          'auth.result': 'error',
          'http.status_code': statusCode,
        },
      })
    }
    throw error
  }
}

// Dashboard-only APIs may still need org context and rate limiting, but they
// must not accept customer API keys or MCP tokens. Use after requireOrg.
export const requireDashboardSession = async (c: Context, next: () => Promise<void>) => {
  const authContext = c.get('authContext') as AuthContext | undefined
  if (authContext?.authMethod !== 'session') {
    return errorResponse(c, 403, 'Dashboard session required', 'SESSION_REQUIRED')
  }
  return next()
}

// ============================================================================
// ERROR RESPONSE
// ============================================================================

interface ApiError {
  error: string
  code: string
  details?: unknown
}

type StatusCode = 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503

export function errorResponse(c: Context, status: StatusCode, error: string, code: string, details?: unknown) {
  const body: ApiError = { error, code }
  if (details) body.details = details
  return c.json(body, status)
}

export function zodErrorDetails(error: ZodError) {
  return z.flattenError(error)
}

export function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; cause?: { code?: string } }
  return err.code === '23505' || err.cause?.code === '23505'
}

export function requiredParam(c: Context, name: string): string {
  const value = c.req.param(name)
  if (!value) {
    throw new HTTPException(400, { message: `Missing path parameter: ${name}` })
  }
  return value
}

export function requiredUuidParam(c: Context, name: string): string {
  const value = requiredParam(c, name)
  if (!z.string().uuid().safeParse(value).success) {
    throw new HTTPException(400, { message: `Invalid path parameter: ${name}` })
  }
  return value
}
