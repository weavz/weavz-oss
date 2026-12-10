import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { PgDialect } from 'drizzle-orm/pg-core'
import { apiKeys, connectSessions, workspaces } from '@weavz/core/db'
import { claimOAuth2Token, createConnection } from '@weavz/core/connections'
import type { Runtime } from '@weavz/core/providers'
import connectRoute from '../../src/routes/connect'
import type { AppBindings } from '../../src/routes/_helpers'

const counters = vi.hoisted(() => ({ state: 0, connection: 0 }))

vi.mock('@weavz/core/integrations', () => {
  const auth = { key: 'oauth2', type: 'OAUTH2', oauth2: {} }
  return {
    getIntegrationAuthConfig: vi.fn(async () => auth),
    getIntegrationAuthOptions: vi.fn(async () => [auth]),
    getIntegrationAuthProps: vi.fn(async () => ({})),
    getIntegrationMetadata: vi.fn(async () => ({ displayName: 'Example OAuth' })),
  }
})

vi.mock('@weavz/core/connections', async importOriginal => ({
  ...await importOriginal<typeof import('@weavz/core/connections')>(),
  generateAuthorizationUrl: vi.fn(async () => {
    const state = `oauth-state-${++counters.state}`
    return { state, authorizationUrl: `https://provider.example/authorize?state=${state}` }
  }),
  claimOAuth2Token: vi.fn(async () => ({ access_token: 'fixture-token' })),
  createConnection: vi.fn(async () => ({ id: `550e8400-e29b-41d4-a716-${String(++counters.connection).padStart(12, '0')}` })),
}))

vi.mock('@weavz/core/billing', async importOriginal => ({
  ...await importOriginal<typeof import('@weavz/core/billing')>(),
  checkResourceQuota: vi.fn(async () => ({ allowed: true, current: 0, limit: Infinity, plan: 'free' })),
}))

vi.mock('@weavz/core/observability', async importOriginal => ({
  ...await importOriginal<typeof import('@weavz/core/observability')>(),
  logActivity: vi.fn(async () => {}),
}))

vi.mock('../../src/lib/connect/oauth-app-policy', () => ({
  resolveOAuthAppIdForConnect: vi.fn(async () => ({ oauthAppId: '550e8400-e29b-41d4-a716-446655440003' })),
  getOAuthAppPolicy: vi.fn(),
}))

vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: vi.fn() }))

const orgId = '550e8400-e29b-41d4-a716-446655440099'
const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const customerOrigin = 'https://app.example.com'
const apiOrigin = 'https://platform.example.com'
const dashboardOrigin = 'https://dashboard.example.com'
const keyHeaders = { Authorization: 'Bearer wvz_browser_fixture', 'Content-Type': 'application/json' }

type Session = Record<string, any>

function createBrowserFixture() {
  const sessions: Session[] = []
  const dialect = new PgDialect()
  const chain = (kind: 'select' | 'insert' | 'update' | 'delete', initialTable?: unknown) => {
    let table = initialTable
    let values: Record<string, any> = {}
    let params: unknown[] = []
    const result: Record<string, any> = {}
    result.from = (value: unknown) => { table = value; return result }
    result.where = (condition: any) => { params = dialect.sqlToQuery(condition).params; return result }
    result.limit = result.for = () => result
    result.values = result.set = (value: Record<string, any>) => { values = value; return result }
    const rows = () => {
      if (table === apiKeys) return kind === 'select' ? [{ id: 'key-1', orgId, permissions: null, expiresAt: null }] : []
      if (table === workspaces) return [{ id: workspaceId }]
      if (table !== connectSessions) return []
      if (kind === 'insert') {
        const session = {
          id: `650e8400-e29b-41d4-a716-${String(sessions.length + 1).padStart(12, '0')}`,
          createdAt: new Date(), ...values,
        }
        sessions.push(session)
        return [session]
      }
      if (kind === 'delete') return []
      const matching = sessions.filter(session => params.includes(session.id) || params.includes(session.tokenHash) || params.includes(session.oauthState))
      if (kind === 'update') for (const session of matching) Object.assign(session, values)
      return matching
    }
    result.returning = () => Promise.resolve(rows())
    result.then = (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject)
    result.catch = (reject: any) => Promise.resolve(rows()).catch(reject)
    return result
  }
  const db = {
    select: () => chain('select'),
    insert: (table: unknown) => chain('insert', table),
    update: (table: unknown) => chain('update', table),
    delete: (table: unknown) => chain('delete', table),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  }
  const runtime = {
    db,
    config: {
      publicUrl: apiOrigin, dashboardUrl: dashboardOrigin,
      encryptionKey: '12345678901234567890123456789012',
      betterAuthSecret: '', betterAuthUrl: '', serviceKey: 'fixture-only',
    },
  } as unknown as Runtime
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); await next() })
  app.route('/', connectRoute)

  async function start(externalId: string, headers: Record<string, string> = { Origin: customerOrigin }) {
    const response = await app.request('/api/v1/connect/token', {
      method: 'POST', headers: { ...keyHeaders, ...headers },
      body: JSON.stringify({ integrationName: 'example-oauth', connectionName: 'Example', externalId, workspaceId }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as { token: string }
    const init = await app.request('/api/v1/connect/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: body.token }),
    })
    expect(init.status).toBe(200)
    const session = sessions[sessions.length - 1]
    return { session, cookie: init.headers.get('Set-Cookie')! }
  }

  const callback = (session: Session, cookie: string) => app.request(
    `/api/v1/connect/oauth-callback?state=${encodeURIComponent(session.oauthState)}&code=fixture-code`,
    { headers: { Cookie: cookie } },
  )

  return { start, callback, sessions }
}

function cookiePair(setCookie: string): string { return setCookie.split(';')[0] }
function cookieName(session: Session): string { return `weavz_connect_verify_${session.id}` }

beforeEach(() => { vi.clearAllMocks(); counters.state = 0; counters.connection = 0 })

describe('Hosted OAuth browser isolation', () => {
  it('persists the backend-supplied frontend Origin and targets it in the actual OAuth callback', async () => {
    const { start, callback } = createBrowserFixture()
    const { session, cookie } = await start('customer-one')
    expect(session.origin).toBe(customerOrigin)
    expect(cookie).toContain(`${cookieName(session)}=${session.tokenHash}; HttpOnly; Secure; SameSite=Lax; Path=/api/v1/connect; Max-Age=3600`)

    const response = await callback(session, cookiePair(cookie))
    const html = await response.text()
    expect(response.status).toBe(200)
    expect(html).toContain(`var TARGET_ORIGIN = "${customerOrigin}";`)
    expect(html).not.toContain(`var TARGET_ORIGIN = "${dashboardOrigin}";`)
    expect(html).toContain("status: 'success'")
    expect(claimOAuth2Token).toHaveBeenCalledTimes(1)
    expect(session.status).toBe('COMPLETED')
  })

  it('completes two overlapping OAuth sessions using the same browser cookie jar', async () => {
    const { start, callback } = createBrowserFixture()
    const first = await start('customer-one')
    const second = await start('customer-two')
    const jar = new Map([first.cookie, second.cookie].map(header => {
      const pair = cookiePair(header)
      const index = pair.indexOf('=')
      return [pair.slice(0, index), pair.slice(index + 1)]
    }))
    expect(jar.size).toBe(2)
    const cookies = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')

    for (const current of [first, second]) {
      const html = await (await callback(current.session, cookies)).text()
      expect(html).toContain("status: 'success'")
      expect(html).toContain(`externalId: "${current.session.externalId}"`)
      expect(current.session.status).toBe('COMPLETED')
    }
    expect(claimOAuth2Token).toHaveBeenCalledTimes(2)
    expect(createConnection).toHaveBeenCalledTimes(2)
  })

  it('accepts the exact legacy cookie for an OAuth session already in flight', async () => {
    const { start, callback } = createBrowserFixture()
    const { session } = await start('legacy-customer')
    const html = await (await callback(session, `other=value; weavz_connect_verify=${session.tokenHash}`)).text()
    expect(html).toContain("status: 'success'")
    expect(claimOAuth2Token).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['missing cookie', (_session: Session) => ''],
    ['wrong session name', (session: Session) => `weavz_connect_verify_another-session=${session.tokenHash}`],
    ['forged prefix', (session: Session) => `attacker_${cookieName(session)}=${session.tokenHash}`],
    ['forged suffix', (session: Session) => `${cookieName(session)}_attacker=${session.tokenHash}`],
    ['partial hash', (session: Session) => `${cookieName(session)}=${session.tokenHash.slice(0, -1)}`],
    ['hash with a suffix', (session: Session) => `${cookieName(session)}=${session.tokenHash}garbage`],
    ['legacy forged prefix', (session: Session) => `attacker_weavz_connect_verify=${session.tokenHash}`],
    ['legacy hash with a suffix', (session: Session) => `weavz_connect_verify=${session.tokenHash}garbage`],
    ['invalid session cookie plus valid legacy cookie', (session: Session) => `${cookieName(session)}=wrong; weavz_connect_verify=${session.tokenHash}`],
    ['empty session cookie plus valid legacy cookie', (session: Session) => `${cookieName(session)}=; weavz_connect_verify=${session.tokenHash}`],
  ])('rejects %s before exchanging a provider code', async (_label, makeCookie) => {
    const { start, callback } = createBrowserFixture()
    const { session } = await start('customer-one')
    const html = await (await callback(session, makeCookie(session))).text()
    expect(html).toContain('Session verification failed')
    expect(claimOAuth2Token).not.toHaveBeenCalled()
    expect(createConnection).not.toHaveBeenCalled()
    expect(session.status).toBe('CONNECTING')
  })
})
