import { describe, expect, it } from 'vitest'
import { missingManagedOAuthMessage, oauthSetupDetails, resolveOAuthAppIdForConnect, type OAuthAppPolicy } from '../../src/lib/connect/oauth-app-policy'
import { createMockCache } from '../helpers'
import type { Runtime } from '@weavz/core/providers'

function runtimeWithOAuthRows(orgRows: unknown[], platformRows: unknown[]): Runtime {
  const results = [orgRows, platformRows]
  const db = {
    select: () => {
      const rows = results.shift() || []
      const chain: Record<string, any> = {}
      chain.from = () => chain
      chain.where = () => chain
      chain.orderBy = () => Promise.resolve(rows)
      chain.then = (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject)
      return chain
    },
  } as any

  return {
    db,
    cache: createMockCache(),
    config: {
      encryptionKey: '12345678901234567890123456789012',
      publicUrl: 'http://localhost:3000',
      betterAuthSecret: '',
      betterAuthUrl: '',
      serviceKey: 'test-service-key-12345',
    },
  } as Runtime
}

describe('resolveOAuthAppIdForConnect', () => {
  it('uses the platform OAuth app when no tenant app exists', async () => {
    const runtime = runtimeWithOAuthRows([], [{
      id: '00000000-0000-0000-0000-000000000001',
      displayName: 'Platform Gmail',
      clientId: 'platform-client',
      orgId: null,
    }])

    const result = await resolveOAuthAppIdForConnect(runtime, 'org-1', 'gmail')

    expect(result).toEqual({ oauthAppId: '00000000-0000-0000-0000-000000000001' })
  })

  it('keeps Weavz-managed OAuth as the default even when tenant apps exist', async () => {
    const runtime = runtimeWithOAuthRows([{
      id: '00000000-0000-0000-0000-000000000002',
      displayName: 'Tenant Gmail',
      clientId: 'tenant-client',
      orgId: 'org-1',
    }], [{
      id: '00000000-0000-0000-0000-000000000001',
      displayName: 'Platform Gmail',
      clientId: 'platform-client',
      orgId: null,
    }])

    const result = await resolveOAuthAppIdForConnect(runtime, 'org-1', 'gmail')

    expect(result).toEqual({ oauthAppId: '00000000-0000-0000-0000-000000000001' })
  })

  it('uses a tenant OAuth app only when custom mode selects a real app UUID', async () => {
    const runtime = runtimeWithOAuthRows([{
      id: '00000000-0000-0000-0000-000000000002',
      displayName: 'Tenant Gmail',
      clientId: 'tenant-client',
      orgId: 'org-1',
    }], [{
      id: '00000000-0000-0000-0000-000000000001',
      displayName: 'Platform Gmail',
      clientId: 'platform-client',
      orgId: null,
    }])

    const result = await resolveOAuthAppIdForConnect(
      runtime,
      'org-1',
      'gmail',
      'custom',
      '00000000-0000-0000-0000-000000000002',
    )

    expect(result).toEqual({ oauthAppId: '00000000-0000-0000-0000-000000000002' })
  })

  it('rejects custom OAuth mode without a real app UUID', async () => {
    const runtime = runtimeWithOAuthRows([], [{
      id: '00000000-0000-0000-0000-000000000001',
      displayName: 'Platform Gmail',
      clientId: 'platform-client',
      orgId: null,
    }])

    const result = await resolveOAuthAppIdForConnect(runtime, 'org-1', 'gmail', 'custom')

    expect(result).toEqual({
      error: expect.objectContaining({
        status: 400,
        code: 'OAUTH_APP_REQUIRED',
      }),
    })
  })

  it('returns a structured error before a connect session is created when no OAuth app exists', async () => {
    const runtime = runtimeWithOAuthRows([], [])

    const result = await resolveOAuthAppIdForConnect(runtime, 'org-1', 'gmail')

    expect(result).toEqual({
      error: expect.objectContaining({
        status: 400,
        code: 'NO_OAUTH_APP',
        error: expect.stringContaining('Register your own OAuth app'),
        details: expect.objectContaining({
          integrationName: 'gmail',
          platformOAuthAvailable: false,
          requiresCustomOAuthApp: true,
          upgradeRequired: false,
          setupPath: '/settings?tab=oauth-apps&oauthIntegration=gmail',
        }),
      }),
    })
  })

  it('explains upgrade path when managed OAuth is missing and tenant apps are locked', () => {
    const policy: OAuthAppPolicy = {
      apps: [],
      orgApps: [],
      platformApps: [],
      tenantOAuthAppsAllowed: false,
      plan: 'pro',
      limit: 0,
    }

    expect(missingManagedOAuthMessage('hubspot', policy)).toContain('Upgrade to Team')
    expect(oauthSetupDetails('hubspot', policy)).toEqual(expect.objectContaining({
      requiredPlan: 'team',
      plan: 'pro',
      platformOAuthAvailable: false,
      requiresCustomOAuthApp: true,
      upgradeRequired: true,
      billingPath: '/billing',
    }))
  })
})
