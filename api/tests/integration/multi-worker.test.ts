/**
 * Multi-Worker Integration Tests
 *
 * Tests cross-worker communication via CF Service Bindings.
 * Verifies API Gateway → Execution Worker → Integration Worker flow.
 *
 * REQUIRES: Deployed CF workers (wrangler dev can't connect service bindings
 * between separate unstable_dev instances in wrangler 4.x).
 *
 * Run: WEAVZ_TEST_BASE_URL=https://dev-platform.weavz.io npm run test:workers
 * Or:  npm run deploy:workers:cf:dev && WEAVZ_TEST_BASE_URL=... npm run test:workers
 *
 * Excluded from `npm run test` — see vitest.config.ts.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  setupMultiWorkerTest,
  teardownMultiWorkerTest,
  makeAuthRequest,
  expectSuccessResponse,
  expectErrorResponse,
  getTestWorkspaceId,
} from '../helpers/multi-worker'
import type { MultiWorkerTestContext } from '../helpers/multi-worker'

const configuredTestBaseUrl = process.env.WEAVZ_TEST_BASE_URL || process.env.BASE_URL
const isRemoteTestTarget = Boolean(
  configuredTestBaseUrl?.startsWith('http://') || configuredTestBaseUrl?.startsWith('https://')
)
const testOnlyServiceKeys = new Set([
  'test-service-key-12345',
  'local-test-service-key-12345',
])
const serviceCredential = process.env.SK || process.env.SERVICE_KEY
const hasCredentialedRemoteAccess = !isRemoteTestTarget || Boolean(
  serviceCredential && !testOnlyServiceKeys.has(serviceCredential)
)
const credentialedIt = hasCredentialedRemoteAccess ? it : it.skip
if (isRemoteTestTarget && !hasCredentialedRemoteAccess) {
  console.warn('Skipping credentialed remote checks: set SK or SERVICE_KEY to run them')
}

describe('Multi-Worker Integration', () => {
  let ctx: MultiWorkerTestContext

  beforeAll(
    async () => {
      ctx = await setupMultiWorkerTest()
    },
    60000 // 60s timeout for worker startup
  )

  afterAll(async () => {
    await teardownMultiWorkerTest(ctx)
  })

  describe('Cross-Worker Communication', () => {
    it('should list integrations via Integration Worker', async () => {
      const response = await makeAuthRequest(ctx.baseUrl, '/api/v1/integrations')
      const data = await expectSuccessResponse(response)

      expect(data.integrations).toBeInstanceOf(Array)
      expect(data.integrations.length).toBeGreaterThan(100)
      expect(data.integrations[0]).toHaveProperty('name')
      expect(data.integrations[0]).toHaveProperty('displayName')
      expect(data.integrations[0]).toHaveProperty('version')
    })

    it('should get single integration metadata', async () => {
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/integrations/slack'
      )
      const data = await expectSuccessResponse(response)

      expect(data.integration.name).toBe('slack')
      expect(data.integration.displayName).toBe('Slack')
      expect(data.integration.auth?.type).toBe('OAUTH2')
    })

    credentialedIt('should execute action through gateway and execution workers', async () => {
      // Metadata tests prove Gateway -> Integration Worker. This proves
      // Gateway -> Execution Worker on a connectionless action.
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            actionName: 'parse_date',
            input: {
              dateString: '2026-05-11T00:00:00Z',
              timezone: 'UTC',
            },
            workspaceId: getTestWorkspaceId(),
          }),
        }
      )

      const data = await expectSuccessResponse(response)
      expect(data.output).toBeDefined()
      expect(data.output.year).toBe(2026)
    })
  })

  describe('Error Propagation', () => {
    it('should return 404 when integration not found', async () => {
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/integrations/nonexistent-integration'
      )
      const error = await expectErrorResponse(response, 404)
      expect(error.error).toBeDefined()
    })

    credentialedIt('should return 404 when action not found', async () => {
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            actionName: 'nonexistent_action',
            input: {},
            workspaceId: getTestWorkspaceId(),
          }),
        }
      )
      const error = await expectErrorResponse(response, 404)
      expect(error.error).toContain('Action not found')
    })

    credentialedIt('should return structured error on execution failure', async () => {
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            actionName: 'parse_date',
            input: {
              dateString: '2026-05-11T00:00:00Z',
              timezone: 'Not/AZone',
            },
            workspaceId: getTestWorkspaceId(),
          }),
        }
      )

      // Expect error status (400 or 500)
      expect([400, 500]).toContain(response.status)
      const error = await response.json()
      expect(error.error).toBeDefined()
    })

    credentialedIt('should handle missing required fields', async () => {
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            // Missing actionName
            input: {},
          }),
        }
      )

      expect(response.status).toBe(400)
      const error = await response.json()
      expect(error.error).toBeDefined()
    })
  })

  describe('Request Flow & Performance', () => {
    it('should handle concurrent requests', async () => {
      const requests = Array.from({ length: 10 }, () =>
        makeAuthRequest(ctx.baseUrl, '/api/v1/integrations')
      )

      const responses = await Promise.all(requests)
      expect(responses.every(r => r.ok)).toBe(true)

      const data = await Promise.all(responses.map(r => r.json()))
      expect(data.every(d => d.integrations.length > 100)).toBe(true)
    })

    credentialedIt('should complete action execution in reasonable time', async () => {
      const startTime = Date.now()

      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            actionName: 'parse_date',
            input: {
              dateString: '2026-05-11T00:00:00Z',
              timezone: 'UTC',
            },
            workspaceId: getTestWorkspaceId(),
          }),
        }
      )

      const duration = Date.now() - startTime
      await expectSuccessResponse(response)

      // Should complete in under 5 seconds (network latency included)
      expect(duration).toBeLessThan(5000)
    })

    it('should handle sequential requests efficiently', async () => {
      const startTime = Date.now()

      for (let i = 0; i < 5; i++) {
        const response = await makeAuthRequest(
          ctx.baseUrl,
          '/api/v1/integrations/slack'
        )
        await expectSuccessResponse(response)
      }

      const duration = Date.now() - startTime

      // 5 metadata requests should complete quickly (metadata is cached)
      expect(duration).toBeLessThan(2000)
    })
  })

  describe('Service Binding Health', () => {
    credentialedIt('should proxy requests correctly to Execution Worker', async () => {
      // Any action execution proves Service Binding works
      const response = await makeAuthRequest(
        ctx.baseUrl,
        '/api/v1/actions/execute',
        {
          method: 'POST',
          body: JSON.stringify({
            integrationName: 'datetime',
            actionName: 'parse_date',
            input: {
              dateString: '2024-01-01T00:00:00Z',
              timezone: 'UTC',
            },
            workspaceId: getTestWorkspaceId(),
          }),
        }
      )

      const data = await expectSuccessResponse(response)
      expect(data.output).toBeDefined()
      expect(data.output.year).toBe(2024)
    })

    it('should proxy requests correctly to Integration Worker', async () => {
      // Metadata endpoint hits Integration Worker directly
      const response = await makeAuthRequest(ctx.baseUrl, '/api/v1/integrations')
      const data = await expectSuccessResponse(response)

      expect(data.integrations).toBeDefined()
      expect(Array.isArray(data.integrations)).toBe(true)
    })
  })

  describe('Auth Middleware', () => {
    it('should reject requests without auth header', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/v1/workspaces`)
      expect(response.status).toBe(401)
    })

    it('should reject requests with invalid API key', async () => {
      const response = await fetch(`${ctx.baseUrl}/api/v1/workspaces`, {
        headers: {
          Authorization: 'Bearer invalid_key',
        },
      })
      expect(response.status).toBe(401)
    })

    credentialedIt('should accept requests with valid service key', async () => {
      const response = await makeAuthRequest(ctx.baseUrl, '/api/v1/workspaces')
      expect(response.ok).toBe(true)
    })
  })
})
