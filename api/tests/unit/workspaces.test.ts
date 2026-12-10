import { describe, expect, it } from 'vitest'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { clearIntegrationCache, registerAdvancedCodePiece, registerEmbeddedIntegrations } from '@weavz/core/integrations'

const SERVICE_HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

describe('workspace integrations', () => {
  function registerMultiAuthWorkspaceTestIntegration() {
    registerEmbeddedIntegrations({
      'multi-auth-workspace-test': {
        metadata: () => ({
          displayName: 'Multi Auth Workspace Test',
          description: '',
          logoUrl: '',
          auth: [
            { type: 'SECRET_TEXT', displayName: 'API token', required: true },
            {
              type: 'BASIC_AUTH',
              displayName: 'Basic auth',
              required: true,
              username: { displayName: 'Username' },
              password: { displayName: 'Password' },
            },
          ],
          actions: {
            ping: {
              name: 'ping',
              displayName: 'Ping',
              description: '',
              requireAuth: true,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()
  }

  it('allows no-auth integrations to be added without a fixed connection', async () => {
    registerEmbeddedIntegrations({
      'no-auth-workspace-test': {
        metadata: () => ({
          displayName: 'No Auth Workspace Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {
            echo: {
              name: 'echo',
              displayName: 'Echo',
              description: '',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: VALID_ORG,
      }],
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440002',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        integrationName: 'no-auth-workspace-test',
        alias: 'noauth',
        connectionStrategy: 'fixed',
        connectionId: null,
      }],
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          integrationName: 'no-auth-workspace-test',
          alias: 'noauth',
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(201)
      expect(json.integration.connectionId).toBeNull()

      // The builder's account-free setup uses per-user routing for identity
      // and must not send the catalog's NONE option as an auth method.
      const builder = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST', headers: SERVICE_HEADERS,
        body: JSON.stringify({ integrationName: 'no-auth-workspace-test', alias: 'builder_noauth', connectionStrategy: 'per_user' }),
      })
      expect(builder.status, JSON.stringify(await builder.clone().json())).toBe(201)
      const invalidMethod = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST', headers: SERVICE_HEADERS,
        body: JSON.stringify({ integrationName: 'no-auth-workspace-test', alias: 'builder_noauth', connectionStrategy: 'per_user', authMethodKey: 'none' }),
      })
      expect(invalidMethod.status).toBe(400)
      expect(await invalidMethod.json()).toMatchObject({ code: 'AUTH_NOT_SUPPORTED' })
    } finally {
      clearIntegrationCache()
    }
  })

  it('requires authMethodKey when an integration has multiple auth options', async () => {
    registerMultiAuthWorkspaceTestIntegration()

    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: VALID_ORG,
      }],
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          integrationName: 'multi-auth-workspace-test',
          alias: 'multi_auth',
          connectionStrategy: 'per_user',
        }),
      })

      const json = await res.json() as any
      expect(res.status).toBe(400)
      expect(json.code).toBe('AUTH_METHOD_REQUIRED')
    } finally {
      clearIntegrationCache()
    }
  })

  it('stores the selected authMethodKey without OAuth policy for non-OAuth methods', async () => {
    registerMultiAuthWorkspaceTestIntegration()
    const insertValues: unknown[] = []
    const selectResults: unknown[][] = [[{
      id: '550e8400-e29b-41d4-a716-446655440001',
      orgId: VALID_ORG,
    }], []]
    const runtime = createMockRuntime({
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440005',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        integrationName: 'multi-auth-workspace-test',
        alias: 'multi_auth',
        connectionStrategy: 'per_user',
        connectionId: null,
        authMethodKey: 'basic_auth',
        oauthAppMode: null,
        oauthAppId: null,
      }],
      insertValues,
    })
    const originalSelect = runtime.db.select
    runtime.db.select = () => {
      const result = selectResults.shift() || []
      const chain: Record<string, any> = {}
      chain.from = () => chain
      chain.where = () => chain
      chain.limit = () => chain
      chain.orderBy = () => chain
      chain.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
      return chain
    }

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          integrationName: 'multi-auth-workspace-test',
          alias: 'multi_auth',
          connectionStrategy: 'per_user',
          authMethodKey: 'basic_auth',
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(201)
      expect((insertValues[0] as any).authMethodKey).toBe('basic_auth')
      expect((insertValues[0] as any).oauthAppMode).toBeNull()
      expect((insertValues[0] as any).oauthAppId).toBeNull()
    } finally {
      runtime.db.select = originalSelect
      clearIntegrationCache()
    }
  })

  it('stores Advanced Code sandbox policy as workspace integration settings', async () => {
    await registerAdvancedCodePiece()
    clearIntegrationCache()

    const insertValues: unknown[] = []
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: VALID_ORG,
      }],
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440003',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        integrationName: 'advanced-code',
        alias: 'advanced-code',
        connectionStrategy: 'fixed',
        connectionId: null,
        settings: {},
      }],
      insertValues,
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
        method: 'POST',
        headers: SERVICE_HEADERS,
        body: JSON.stringify({
          integrationName: 'advanced-code',
          settings: {
            advancedCode: {
              timeoutSeconds: 300,
              sandboxPersistence: 'persistent',
              storageMountScope: 'external',
              storageExternalId: 'customer-123',
            },
          },
        }),
      })

      const json = await res.json() as any
      expect(res.status, JSON.stringify(json)).toBe(201)
      expect((insertValues[0] as any).settings).toEqual({
        advancedCode: {
          timeoutSeconds: 300,
          sandboxPersistence: 'persistent',
          storageMountScope: 'external',
          storageExternalId: 'customer-123',
        },
      })
    } finally {
      clearIntegrationCache()
    }
  })

  it('stores persistence policy as workspace integration settings for stateful built-in tools', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: VALID_ORG,
      }],
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440004',
        workspaceId: '550e8400-e29b-41d4-a716-446655440001',
        integrationName: 'storage',
        alias: 'storage',
        connectionStrategy: 'fixed',
        connectionId: null,
        settings: {},
      }],
      insertValues,
    })

    const app = createTestApp(runtime)
    const res = await app.request('/api/v1/workspaces/550e8400-e29b-41d4-a716-446655440001/integrations', {
      method: 'POST',
      headers: SERVICE_HEADERS,
      body: JSON.stringify({
        integrationName: 'storage',
        settings: {
          persistence: {
            scope: 'external',
            externalId: 'customer-123',
          },
        },
      }),
    })

    const json = await res.json() as any
    expect(res.status, JSON.stringify(json)).toBe(201)
    expect((insertValues[0] as any).settings).toEqual({
      persistence: {
        scope: 'external',
        externalId: 'customer-123',
      },
    })
  })
})
