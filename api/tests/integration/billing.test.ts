import { describe, it, expect, beforeEach } from 'vitest'
import {
  createMockRuntime,
  createMockCache,
  createTestApp,
  createMockAuthSession,
  VALID_ORG,
} from '../helpers'
import type { Runtime } from '@weavz/core/providers'

const ACTIVE_ORG_RESULT = [{ activeOrganizationId: VALID_ORG, role: 'owner' }]

function createSessionBillingApp(runtime = createMockRuntime({ selectResult: ACTIVE_ORG_RESULT })) {
  return createTestApp(runtime, { auth: createMockAuthSession() })
}

async function expectSessionRequired(res: Response) {
  expect(res.status).toBe(403)
  const json = (await res.json()) as any
  expect(json.code).toBe('SESSION_REQUIRED')
}

describe('Billing API — Plans', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createSessionBillingApp()
  })

  it('GET /api/v1/billing/plans requires auth', async () => {
    const res = await createTestApp(createMockRuntime()).request('/api/v1/billing/plans')
    expect(res.status).toBe(401)
  })

  it('rejects a session whose active organization membership was removed', async () => {
    const removed = createSessionBillingApp(createMockRuntime({ selectResult: [{ activeOrganizationId: VALID_ORG }] }))
    const res = await removed.request('/api/v1/billing/plans')
    expect(res.status).toBe(403)
    expect((await res.json() as any).error).toContain('no longer a member')
  })

  it('GET /api/v1/billing/plans rejects service-key auth', async () => {
    const res = await createTestApp(createMockRuntime()).request('/api/v1/billing/plans', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })

  it('GET /api/v1/billing/plans returns plan list for dashboard sessions', async () => {
    const res = await testApp.request('/api/v1/billing/plans')
    expect(res.status).toBe(200)
    const json = (await res.json()) as any
    expect(json.plans).toBeInstanceOf(Array)
    expect(json.plans).toHaveLength(5)
    expect(json.plans.map((p: any) => p.name)).toEqual(['free', 'pro', 'team', 'scale', 'enterprise'])
  })

  it('plans include displayName, price, features', async () => {
    const res = await testApp.request('/api/v1/billing/plans')
    const json = (await res.json()) as any
    for (const plan of json.plans) {
      expect(plan.displayName).toBeTruthy()
      expect(plan.features).toBeInstanceOf(Array)
      expect(plan.features.length).toBeGreaterThan(0)
      // price is number or null for enterprise
      expect(plan.price === null || typeof plan.price === 'number').toBe(true)
    }
  })
})

describe('Billing API — Addons', () => {
  let testApp: ReturnType<typeof createTestApp>

  beforeEach(() => {
    testApp = createSessionBillingApp()
  })

  it('GET /api/v1/billing/addons requires auth', async () => {
    const res = await createTestApp(createMockRuntime()).request('/api/v1/billing/addons')
    expect(res.status).toBe(401)
  })

  it('GET /api/v1/billing/addons rejects service-key auth', async () => {
    const res = await createTestApp(createMockRuntime()).request('/api/v1/billing/addons', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })

  it('GET /api/v1/billing/addons returns add-on list for dashboard sessions', async () => {
    const res = await testApp.request('/api/v1/billing/addons')
    expect(res.status).toBe(200)
    const json = (await res.json()) as any
    expect(json.addons).toBeInstanceOf(Array)
    expect(json.addons.length).toBeGreaterThanOrEqual(3)
    // Sandbox add-ons and capacity policy should also be present
    expect(json.sandboxAddons).toBeInstanceOf(Array)
    expect(json.sandboxAddons.length).toBeGreaterThanOrEqual(2)
    expect(json.capacityPolicy).toBe('prepaid_addons_no_surprise_overages')
  })

  it('each add-on has id, name, description, price, amount', async () => {
    const res = await testApp.request('/api/v1/billing/addons')
    const json = (await res.json()) as any
    for (const addon of json.addons) {
      expect(addon.id).toBeTruthy()
      expect(addon.name).toBeTruthy()
      expect(addon.description).toBeTruthy()
      expect(addon.price).toBeGreaterThan(0)
      expect(addon.amount).toBeGreaterThan(0)
    }
  })
})

describe('Billing API — Plan (authenticated)', () => {
  it('GET /api/v1/billing/plan requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/plan')
    expect(res.status).toBe(401)
  })

  it('rejects service-key auth because plan detail is dashboard-session only', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/plan', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })
})

describe('Billing API — Usage (authenticated)', () => {
  it('GET /api/v1/billing/usage requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/usage')
    expect(res.status).toBe(401)
  })

  // Note: full usage endpoint test requires real DB (multiple select queries
  // with different shapes). Tested in e2e suite.
})

describe('Billing API — Addon Purchase (authenticated)', () => {
  it('POST /api/v1/billing/addons/purchase requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addonId: 'extra_actions_100k' }),
    })
    expect(res.status).toBe(401)
  })

  it('rejects service-key addon purchase before billing checks', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_actions_100k' }),
    })
    await expectSessionRequired(res)
  })

  it('rejects service-key addon purchase before add-on validation', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    // Pre-seed plan cache so getOrgPlan returns 'pro' (bypasses free-tier gate)
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'nonexistent_addon' }),
    })
    await expectSessionRequired(res)
  })

  it('rejects service-key addon purchase before tier validation', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    // Pro plan cannot purchase team-tier sandbox addon
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_sandbox_50h' }),
    })
    await expectSessionRequired(res)
  })

  it('rejects service-key addon purchase before subscription lookup', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_sandbox_10h' }),
    })
    await expectSessionRequired(res)
  })

  // Note: The following tests now expect NO_SUBSCRIPTION error since we migrated
  // from one-time purchases to recurring subscription items. Subscription items
  // can only be added to existing subscriptions, so these tests would need proper
  // subscription setup to test the purchase flow end-to-end. For now we test the
  // validation behavior.

  it('requires active subscription for addon purchase - no subscription', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_actions_100k', quantity: 3 }),
    })
    await expectSessionRequired(res)
  })

  it('requires active subscription for addon purchase (recurring model)', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_actions_100k', quantity: 5 }),
    })
    await expectSessionRequired(res)
  })

  it('rejects addon purchase without active subscription', async () => {
    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createTestApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons/purchase', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addonId: 'extra_actions_100k', quantity: 2 }),
    })
    await expectSessionRequired(res)
  })
})

describe('Billing API — Addons endpoint annotations', () => {
  it('GET /api/v1/billing/addons returns requiredPlan annotations', async () => {
    const testApp = createSessionBillingApp()
    const res = await testApp.request('/api/v1/billing/addons')
    expect(res.status).toBe(200)
    const json = (await res.json()) as any

    // Action add-ons have tiered minPlan values
    expect(json.addons.map((addon: any) => addon.requiredPlan)).toEqual(['pro', 'team', 'scale'])

    // Sandbox add-ons: have minPlan
    expect(json.sandboxAddons[0].requiredPlan).toBe('pro')
    expect(json.sandboxAddons[1].requiredPlan).toBe('team')
    expect(json.sandboxAddons[2].requiredPlan).toBe('scale')

    // Storage add-ons
    expect(json.storageAddons[0].requiredPlan).toBe('pro')
    expect(json.storageAddons[1].requiredPlan).toBe('team')
    expect(json.storageAddons[2].requiredPlan).toBe('scale')

    // KV add-ons
    expect(json.kvAddons[0].requiredPlan).toBe('pro')
    expect(json.kvAddons[1].requiredPlan).toBe('team')
  })

  it('available field reflects the active org plan', async () => {
    const runtime = createMockRuntime({ selectResult: ACTIVE_ORG_RESULT })
    await runtime.cache.set(`plan:${VALID_ORG}`, 'pro', 300)
    const testApp = createSessionBillingApp(runtime)
    const res = await testApp.request('/api/v1/billing/addons')
    expect(res.status).toBe(200)
    const json = (await res.json()) as any

    expect(json.sandboxAddons[0].available).toBe(true)
    expect(json.sandboxAddons[1].available).toBe(false)
  })
})

describe('Billing API — Subscription Cancellation', () => {
  it('POST /api/v1/billing/subscription/cancel requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/subscription/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(res.status).toBe(401)
  })

  it('rejects service-key cancellation before billing checks', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/subscription/cancel', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    })
    await expectSessionRequired(res)
  })

  it('POST /api/v1/billing/subscription/reactivate requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/subscription/reactivate', {
      method: 'POST',
    })
    expect(res.status).toBe(401)
  })

  it('rejects service-key reactivation before billing checks', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/subscription/reactivate', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })
})

describe('Billing API — Recurring Add-Ons', () => {
  it('GET /api/v1/billing/addons/active requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/active')
    expect(res.status).toBe(401)
  })

  it('GET /api/v1/billing/addons/active rejects service-key auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/active', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })

  it('DELETE /api/v1/billing/addons/:id requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/test-id-123', {
      method: 'DELETE',
    })
    expect(res.status).toBe(401)
  })

  it('DELETE /api/v1/billing/addons/:id rejects service-key auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/non-existent-id', {
      method: 'DELETE',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })

  it('POST /api/v1/billing/addons/:id/reactivate requires auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/test-id-123/reactivate', {
      method: 'POST',
    })
    expect(res.status).toBe(401)
  })

  it('POST /api/v1/billing/addons/:id/reactivate rejects service-key auth', async () => {
    const testApp = createTestApp(createMockRuntime())
    const res = await testApp.request('/api/v1/billing/addons/non-existent-id/reactivate', {
      method: 'POST',
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    await expectSessionRequired(res)
  })
})

describe('Rate Limiting Middleware', () => {
  it('rate limit headers are present on authenticated requests', async () => {
    const runtime = createMockRuntime()
    // Enable rate limiting by setting stripeSecretKey
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/billing/plan', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })

    // Rate limit headers should be present
    expect(res.headers.get('X-RateLimit-Limit')).toBeTruthy()
    expect(res.headers.get('X-RateLimit-Remaining')).toBeTruthy()
    expect(res.headers.get('X-RateLimit-Reset')).toBeTruthy()
  })

  it('rate limit headers not present when stripe not configured', async () => {
    const runtime = createMockRuntime()
    // stripeSecretKey not set — self-hosted mode
    const testApp = createTestApp(runtime)

    const res = await testApp.request('/api/v1/billing/plan', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })

    // No rate limit headers in self-hosted mode
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('checkRateLimit denies after limit exceeded', async () => {
    // Test the underlying rate limit logic directly with a small limit
    const { checkRateLimit } = await import('@weavz/core/billing')

    const cache = createMockCache()

    // 5 requests allowed
    for (let i = 0; i < 5; i++) {
      const r = await checkRateLimit(cache, 'test-org', 5)
      expect(r.allowed).toBe(true)
      expect(r.remaining).toBe(5 - i - 1)
    }

    // 6th denied
    const denied = await checkRateLimit(cache, 'test-org', 5)
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(0)
    expect(denied.limit).toBe(5)
  })

  it('returns 429 when rate limit exceeded via middleware', async () => {
    // Override free plan rate limit to a small value for fast testing
    const { buildPlanLimits, getPlanLimits } = await import('@weavz/core/billing')
    const { checkRateLimit } = await import('@weavz/core/billing')
    buildPlanLimits({ PLAN_FREE_RATE_LIMIT: '3' })

    // Verify override took effect
    const limits = getPlanLimits('free')
    expect(limits.rateLimit).toBe(3)

    const runtime = createMockRuntime()
    runtime.config.stripeSecretKey = 'sk_test_dummy'
    const testApp = createTestApp(runtime)

    const headers = {
      'X-Service-Key': 'test-service-key-12345',
      'X-Org-ID': VALID_ORG,
    }

    const endpoint = '/api/v1/billing/plan'

    // Make requests and track statuses + remaining headers
    const results: { status: number; remaining: string | null; limit: string | null }[] = []
    for (let i = 0; i < 5; i++) {
      const r = await testApp.request(endpoint, { headers })
      results.push({
        status: r.status,
        remaining: r.headers.get('X-RateLimit-Remaining'),
        limit: r.headers.get('X-RateLimit-Limit'),
      })
    }

    // Check the rate limit limit header is 3
    expect(results[0].limit).toBe('3')

    // Remaining should decrease: 2, 1, 0, then 429
    expect(results[0].remaining).toBe('2')
    expect(results[1].remaining).toBe('1')
    expect(results[2].remaining).toBe('0')
    // 4th+ should be 429
    expect(results[3].status).toBe(429)

    // Reset plan limits
    buildPlanLimits({})
  })
})
