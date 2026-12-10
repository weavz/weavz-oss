import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { checkRateLimit, getOrgPlan, getPlanLimits, preAuthRateLimit } from '@weavz/core/billing'
import { CF_RATE_LIMITS, createCfRateLimitProvider } from '../../../packages/core/src/providers/cloudflare/rate-limiter'
import { createMockCache, createMockDb, createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

describe('Cloudflare rate limiting', () => {
  it('serves parallel dashboard reads without any hot-key KV writes', async () => {
    const counts = new Map<string, number>()
    const binding = { limit: vi.fn(async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      return { success: count <= 60 }
    }) }
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'free', 300)
    const write = vi.spyOn(runtime.cache, 'set').mockRejectedValue(new Error('KV PUT failed: 429 Too Many Requests'))
    runtime.rateLimiter = createCfRateLimitProvider({ RATE_LIMIT_60: binding })
    const app = createTestApp(runtime)
    const headers = { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG }
    const responses = await Promise.all(Array.from({ length: 12 }, () => app.request('/api/v1/workspaces', { headers })))
    expect(responses.map(res => res.status)).toEqual(Array(12).fill(200))
    expect(responses[0].headers.has('X-RateLimit-Remaining')).toBe(false)
    expect(write).not.toHaveBeenCalled()
    for (let i = 12; i < 60; i++) await checkRateLimit(runtime.cache, VALID_ORG, 60, runtime.rateLimiter)
    const denied = await app.request('/api/v1/workspaces', { headers })
    expect(denied.status).toBe(429)
    expect((await denied.json()).code).toBe('RATE_LIMITED')
    expect(denied.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(Number(denied.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await checkRateLimit(runtime.cache, 'another-org', 60, runtime.rateLimiter)).toMatchObject({ allowed: true })
  })

  it('also uses the binding for pre-auth ingress and preserves 429 responses', async () => {
    const runtime = createMockRuntime()
    const binding = { limit: vi.fn(async () => ({ success: false })) }
    runtime.rateLimiter = createCfRateLimitProvider({ RATE_LIMIT_60: binding })
    const write = vi.spyOn(runtime.cache, 'set')
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('runtime', runtime); return next() })
    app.use('*', preAuthRateLimit())
    const handler = vi.fn(c => c.json({ ok: true }))
    app.get('/', handler)
    const res = await app.request('/', { headers: { 'cf-connecting-ip': '192.0.2.1' } })
    expect(res.status).toBe(429)
    expect(binding.limit).toHaveBeenCalledWith({ key: 'rate:ip:192.0.2.1' })
    expect(write).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('does not fail a DB-derived plan on a concurrent advisory cache write', async () => {
    const cache = createMockCache()
    vi.spyOn(cache, 'set').mockRejectedValue(new Error('KV PUT failed: 429 Too Many Requests'))
    await expect(getOrgPlan(createMockDb(), cache, 'org')).resolves.toBe('free')
    vi.spyOn(cache, 'set').mockRejectedValue(new Error('unexpected failure'))
    await expect(getOrgPlan(createMockDb(), cache, 'org')).rejects.toThrow('unexpected failure')
  })

  it('configures every plan limit in each execution environment with isolated counters', () => {
    expect(['free', 'pro', 'team', 'scale', 'enterprise'].map(plan => getPlanLimits(plan).rateLimit)).toEqual(CF_RATE_LIMITS)
    const config = readFileSync(new URL('../../../workers/execution/wrangler.toml', import.meta.url), 'utf8')
    const ids: string[] = []
    for (const prefix of ['', 'env.dev.', 'env.production.']) {
      for (const limit of CF_RATE_LIMITS) {
        const pattern = new RegExp(`\\[\\[${prefix.replaceAll('.', '\\.')}ratelimits\\]\\]\\s+name = "RATE_LIMIT_${limit}"\\s+namespace_id = "(\\d+)"\\s+simple = \\{ limit = ${limit}, period = 60 \\}`)
        const match = config.match(pattern)
        expect(match, `${prefix}${limit}`).not.toBeNull()
        ids.push(match![1])
      }
    }
    expect(new Set(ids).size).toBe(ids.length)
  })
})
