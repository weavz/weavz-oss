import { afterEach, describe, expect, it, vi } from 'vitest'
import { encryptObject } from '@weavz/core/crypto'
import { generateAuthorizationUrl, claimOAuth2Token } from '@weavz/core/connections'
import { ConnectionType, OAuth2GrantType, type IntegrationOAuth2Config } from '@weavz/core/types'
import { createOAuthAppSchema } from '../../src/schemas/members'

const ENCRYPTION_KEY = '12345678901234567890123456789012'

function dbReturning(row: Record<string, unknown>) {
  const chain = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve([row])
  }
  return {
    select: () => chain
  } as any
}

async function oauthAppRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '550e8400-e29b-41d4-a716-446655440010',
    orgId: 'org_123',
    integrationName: 'example',
    displayName: 'Example OAuth',
    clientId: 'custom-client-id',
    clientSecret: await encryptObject('custom-client-secret', ENCRYPTION_KEY),
    authUrl: null,
    tokenUrl: null,
    scope: null,
    extraParams: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  }
}

const baseOAuthConfig: IntegrationOAuth2Config = {
  authUrl: 'https://provider.example/oauth/authorize',
  tokenUrl: 'https://provider.example/oauth/token',
  scope: ['base.read']
}

const dataverseOAuthConfig: IntegrationOAuth2Config = {
  authUrl: 'https://{cloud}/{tenantId}/oauth2/v2.0/authorize',
  tokenUrl: 'https://{cloud}/{tenantId}/oauth2/v2.0/token',
  scope: ['{hostUrl}/.default', 'openid', 'offline_access']
}

describe('OAuth app resolution', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('uses tenant OAuth app authorization overrides', async () => {
    const row = await oauthAppRow({
      authUrl: 'https://tenant.example/oauth/authorize',
      scope: 'tenant.read tenant.write',
      extraParams: { audience: 'tenant-api', access_type: 'offline' }
    })

    const result = await generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        connectionName: 'Example',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback'
      },
      baseOAuthConfig,
      row.id as string
    )

    const url = new URL(result.authorizationUrl)
    expect(url.origin + url.pathname).toBe('https://tenant.example/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('custom-client-id')
    expect(url.searchParams.get('scope')).toBe('tenant.read tenant.write')
    expect(url.searchParams.get('audience')).toBe('tenant-api')
    expect(url.searchParams.get('access_type')).toBe('offline')
  })

  it('keeps integration OAuth endpoints when OAuth app override columns are null', async () => {
    const row = await oauthAppRow()

    const result = await generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        connectionName: 'Example',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback'
      },
      baseOAuthConfig,
      row.id as string
    )

    const url = new URL(result.authorizationUrl)
    expect(url.origin + url.pathname).toBe('https://provider.example/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('custom-client-id')
    expect(url.searchParams.get('scope')).toBe('base.read')
  })

  it('interpolates OAuth auth props into authorization URL and scope', async () => {
    const row = await oauthAppRow()
    const params = {
      integrationName: 'example',
      connectionName: 'Example',
      redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
      props: {
        cloud: 'login.microsoftonline.com',
        tenantId: 'contoso.onmicrosoft.com',
        hostUrl: 'https://contoso.api.crm.dynamics.com'
      }
    }

    const result = await generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      params,
      dataverseOAuthConfig,
      row.id as string
    )

    const url = new URL(result.authorizationUrl)
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize')
    expect(url.searchParams.get('scope')).toBe('https://contoso.api.crm.dynamics.com/.default openid offline_access')
  })

  it('rejects unresolved OAuth auth prop placeholders before provider redirect', async () => {
    const row = await oauthAppRow()

    await expect(generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        connectionName: 'Example',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback'
      },
      dataverseOAuthConfig,
      row.id as string
    )).rejects.toThrow('OAuth2 authUrl contains unresolved auth prop placeholder(s): cloud, tenantId')
  })

  it('rejects invalid URL auth prop placeholders before provider redirect', async () => {
    const row = await oauthAppRow()
    const params = {
      integrationName: 'example',
      connectionName: 'Example',
      redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
      props: {
        cloud: 'login.microsoftonline.com',
        tenantId: 'common',
        hostUrl: 'contoso.api.crm.dynamics.com'
      }
    }

    await expect(generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      params,
      dataverseOAuthConfig,
      row.id as string
    )).rejects.toThrow('OAuth2 auth prop {hostUrl} is not a valid URL after auth prop interpolation')
  })

  it('rejects private URL auth prop placeholders before provider redirect', async () => {
    const row = await oauthAppRow()

    await expect(generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        connectionName: 'Example',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
        props: {
          cloud: 'login.microsoftonline.com',
          tenantId: 'common',
          hostUrl: 'https://127.0.0.1'
        }
      },
      dataverseOAuthConfig,
      row.id as string
    )).rejects.toThrow('OAuth2 auth prop {hostUrl} must be a public HTTPS URL after auth prop interpolation')
  })

  it('rejects URL-control characters in OAuth endpoint component props', async () => {
    const row = await oauthAppRow()

    await expect(generateAuthorizationUrl(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        connectionName: 'Example',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
        props: {
          cloud: 'login.microsoftonline.com',
          tenantId: 'common/../evil',
          hostUrl: 'https://contoso.api.crm.dynamics.com'
        }
      },
      dataverseOAuthConfig,
      row.id as string
    )).rejects.toThrow('OAuth2 authUrl auth prop {tenantId} must be a URL-safe component')
  })

  it('uses tenant OAuth app token endpoint overrides', async () => {
    const row = await oauthAppRow({
      tokenUrl: 'https://tenant.example/oauth/token',
      scope: 'tenant.machine'
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'access-token',
        token_type: 'Bearer',
        expires_in: 3600
      })
    } as Response)

    const value = await claimOAuth2Token(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        code: '',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
        grantType: OAuth2GrantType.CLIENT_CREDENTIALS
      },
      baseOAuthConfig,
      row.id as string
    )

    expect(value.type).toBe(ConnectionType.OAUTH2)
    expect(value.token_url).toBe('https://tenant.example/oauth/token')
    expect(value.client_id).toBe('custom-client-id')
    const [, request] = fetchSpy.mock.calls[0]
    expect(request?.body?.toString()).toContain('scope=tenant.machine')
  })

  it('interpolates OAuth auth props into token endpoint before token exchange', async () => {
    const row = await oauthAppRow()

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'access-token',
        token_type: 'Bearer',
        expires_in: 3600
      })
    } as Response)

    const value = await claimOAuth2Token(
      dbReturning(row),
      ENCRYPTION_KEY,
      'org_123',
      {
        integrationName: 'example',
        code: 'authorization-code',
        redirectUrl: 'https://api.weavz.test/api/v1/connect/oauth-callback',
        props: {
          cloud: 'login.microsoftonline.com',
          tenantId: 'contoso.onmicrosoft.com',
          hostUrl: 'https://contoso.api.crm.dynamics.com'
        }
      },
      dataverseOAuthConfig,
      row.id as string
    )

    expect(value.token_url).toBe('https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token')
    expect(value.props).toEqual({
      cloud: 'login.microsoftonline.com',
      tenantId: 'contoso.onmicrosoft.com',
      hostUrl: 'https://contoso.api.crm.dynamics.com'
    })
    expect(fetchSpy.mock.calls[0][0]).toBe('https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token')
  })

  it('rejects non-public OAuth endpoint overrides', () => {
    const base = {
      integrationName: 'github',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    }

    expect(createOAuthAppSchema.safeParse({ ...base, authUrl: 'http://provider.example/oauth/authorize' }).success).toBe(false)
    expect(createOAuthAppSchema.safeParse({ ...base, tokenUrl: 'https://localhost/oauth/token' }).success).toBe(false)
    expect(createOAuthAppSchema.safeParse({ ...base, tokenUrl: 'https://127.0.0.1/oauth/token' }).success).toBe(false)
    expect(createOAuthAppSchema.safeParse({ ...base, tokenUrl: 'https://192.168.1.10/oauth/token' }).success).toBe(false)
    expect(createOAuthAppSchema.safeParse({ ...base, tokenUrl: 'https://provider.example/oauth/token' }).success).toBe(true)
  })
})
