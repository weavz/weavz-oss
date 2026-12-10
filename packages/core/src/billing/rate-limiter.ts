import type { Context, Next } from 'hono'
import type { CacheProvider, RateLimitDecision, RateLimitProvider, Runtime, RuntimeConfig } from '../providers/types'
import { getOrgPlan, getPlanLimits } from './plans'
import type { Database } from '../db/client'
import { isBillingEnforced } from './mode'

// ============================================================================
// PRE-AUTH IP-BASED RATE LIMIT
// ============================================================================

/**
 * IP-based rate limiter for public (pre-auth) routes.
 * Runs BEFORE authentication — uses client IP instead of orgId.
 * Sliding window: {limit} requests per minute per IP.
 */
export function preAuthRateLimit(limit: number | ((c: Context) => number) = 60) {
  return async (c: Context, next: Next) => {
    const runtime = c.get('runtime') as Runtime | undefined
    const cache = runtime?.cache
    if (!cache) return next()

    const resolvedLimit = typeof limit === 'function' ? limit(c) : limit
    if (!Number.isFinite(resolvedLimit) || resolvedLimit <= 0) return next()

    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown'
    const result = await checkRateLimit(cache, `ip:${ip}`, resolvedLimit, runtime?.rateLimiter)
    if (!result.allowed) {
      c.header('Retry-After', String(Math.max(1, result.resetAt - Math.floor(Date.now() / 1000))))
      return c.json({ error: 'Too many requests', code: 'RATE_LIMITED' }, 429)
    }

    return next()
  }
}

// ============================================================================
// RATE LIMIT CHECK
// ============================================================================

export interface RateLimitResult extends RateLimitDecision {
  limit: number
}

export async function checkRateLimit(
  cache: CacheProvider,
  orgId: string,
  limit: number,
  provider?: RateLimitProvider,
): Promise<RateLimitResult> {
  const minuteSlot = Math.floor(Date.now() / 60_000)
  const key = `rate:${orgId}:${minuteSlot}`
  const resetAt = (minuteSlot + 1) * 60 // next minute boundary

  if (limit === Infinity) return { allowed: true, remaining: Infinity, limit, resetAt }
  if (limit <= 0) return { allowed: false, remaining: 0, limit, resetAt }
  if (provider) return { ...await provider.check(`rate:${orgId}`, limit), limit }

  const currentStr = await cache.get(key)
  const current = currentStr ? parseInt(currentStr, 10) : 0

  if (current >= limit) {
    return { allowed: false, remaining: 0, limit, resetAt }
  }

  // Increment (set with 120s TTL to cover current + next minute window)
  const newCount = current + 1
  await cache.set(key, String(newCount), 120)
  return { allowed: true, remaining: limit - newCount, limit, resetAt }
}

// ============================================================================
// HONO MIDDLEWARE
// ============================================================================

export function createRateLimitMiddleware() {
  return async (c: Context, next: Next) => {
    const config = c.get('runtime')?.config as RuntimeConfig | undefined

    // Skip rate limiting when Stripe not configured (self-hosted unlimited mode)
    if (!isBillingEnforced(config)) {
      return next()
    }

    const orgId = c.get('orgId') as string | undefined
    if (!orgId) {
      // No org context (pre-auth routes) — skip
      return next()
    }

    const db = c.get('runtime')?.db as Database
    const cache = c.get('runtime')?.cache as CacheProvider

    const plan = await getOrgPlan(db, cache, orgId)
    const limits = getPlanLimits(plan)
    const result = await checkRateLimit(cache, orgId, limits.rateLimit, c.get('runtime')?.rateLimiter)

    // Set headers regardless of outcome
    c.header('X-RateLimit-Limit', String(result.limit))
    if (result.remaining !== undefined) c.header('X-RateLimit-Remaining', String(result.remaining))
    c.header('X-RateLimit-Reset', String(result.resetAt))

    if (!result.allowed) {
      c.header('Retry-After', String(result.resetAt - Math.floor(Date.now() / 1000)))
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
  }
}
