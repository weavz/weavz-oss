import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { PgDialect } from 'drizzle-orm/pg-core'
import { connections, connectSessions, endUsers, sessions, workspaces, workspaceIntegrations } from '@weavz/core/db'
import { createMockRuntime, createMockAuthSession } from '../helpers'
import connectRoute from '../../src/routes/connect'
import connectionRoute from '../../src/routes/connections'
import type { AppBindings } from '../../src/routes/_helpers'

vi.mock('@weavz/core/integrations', () => ({ getIntegrationAuthOptions: async () => [{ key: 'api_key', type: 'SECRET_TEXT' }], getIntegrationAuthConfig: async () => ({ key: 'api_key', type: 'SECRET_TEXT' }) }))
vi.mock('@weavz/core/billing', async original => ({ ...await original<any>(), checkResourceQuota: async () => ({ allowed: true }) }))
vi.mock('@weavz/core/observability', async original => ({ ...await original<any>(), logActivity: async () => {} }))
vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: () => {} }))
const orgId = '11111111-1111-4111-8111-111111111111', workspaceId = '22222222-2222-4222-8222-222222222222'
const userId = 'auth-random-text', ownId = '33333333-3333-4333-8333-333333333333'
const connectionId = '44444444-4444-4444-8444-444444444444'
function fixture({ role = 'member', connectionScope = 'USER', connectionOwner = ownId, fixed = false } = {}) {
  const runtime = createMockRuntime(), writes: unknown[] = [], identityPredicates: unknown[][] = [], dialect = new PgDialect()
  const chain = (kind: string, initialTable?: unknown) => {
    let table = initialTable, params: unknown[] = [], values: any = {}
    const builder: any = {}
    builder.from = (next: unknown) => { table = next; return builder }
    builder.where = (condition: any) => { params = dialect.sqlToQuery(condition).params; return builder }
    builder.leftJoin = builder.limit = builder.orderBy = () => builder
    builder.set = builder.values = (next: unknown) => { values = next; return builder }
    const result = () => {
      if (kind !== 'select') { writes.push({ table, values }); return [{ id: connectionId, expiresAt: new Date(Date.now() + 60_000), ...values }] }
      if (table === sessions) return [{ activeOrganizationId: orgId, role }]
      if (table === workspaces) return [{ id: workspaceId }]
      if (table === endUsers) { identityPredicates.push(params); return params.includes(userId) && (params.includes('my-external-id') || params.includes(ownId)) ? [{ id: ownId }] : [] }
      if (table === workspaceIntegrations) return fixed ? [{ id: 'alias', workspaceId, integrationName: 'fixture-app', authMethodKey: 'api_key', connectionStrategy: 'fixed' }] : []
      if (table === connections && params.includes(connectionId)) return [{ id: connectionId, workspaceId, endUserId: connectionOwner, scope: connectionScope, integrationName: 'fixture-app' }]
      return []
    }
    builder.returning = () => Promise.resolve(result())
    builder.then = (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject)
    builder.catch = (reject: any) => Promise.resolve(result()).catch(reject)
    return builder
  }
  runtime.db = { select: () => chain('select'), insert: (table: unknown) => chain('insert', table), update: (table: unknown) => chain('update', table), delete: (table: unknown) => chain('delete', table) } as any
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', createMockAuthSession(userId)); await next() })
  app.route('/', connectRoute); app.route('/', connectionRoute)
  const request = (path: string, body: unknown, method = 'POST') => app.request(path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { request, writes, identityPredicates }
}
const body = { type: 'SECRET_TEXT', integrationName: 'fixture-app', connectionName: 'My account', displayName: 'My account', authMethodKey: 'api_key', externalId: 'my-account', workspaceId, scope: 'USER', endUserId: 'my-external-id', secretText: 'fixture-only-secret' }
describe('session credential HTTP authority', () => {
  it.each(['/api/v1/connections', '/api/v1/connect/token'])('allows exact own USER creation on %s', async path => {
    const f = fixture(), response = await f.request(path, body)
    expect(response.status).toBe(path.endsWith('/token') ? 200 : 201)
    expect(f.identityPredicates[0]).toEqual(expect.arrayContaining([orgId, workspaceId, userId, 'my-external-id']))
    expect(f.writes.some((write: any) => write.table === (path.endsWith('/token') ? connectSessions : connections) && write.values.endUserId === ownId)).toBe(true)
    expect(await response.text()).not.toContain('fixture-only-secret')
  })
  it.each(['/api/v1/connections', '/api/v1/connect/token'])('rejects shared and foreign-user creation on %s before mutation', async path => {
    for (const overrides of [{ scope: 'WORKSPACE' }, { scope: 'ORGANIZATION' }, { endUserId: 'another-user' }]) {
      const f = fixture(); expect((await f.request(path, { ...body, ...overrides })).status).toBe(403); expect(f.writes).toEqual([])
    }
  })
  it.each([{ connectionScope: 'WORKSPACE' }, { connectionOwner: 'another-user' }, { fixed: true }])('rejects unsafe credential deletion %j', async options => {
    const f = fixture(options); expect((await f.request(`/api/v1/connections/${connectionId}`, undefined, 'DELETE')).status).toBe(403); expect(f.writes).toEqual([])
  })
  it('allows own deletion and fresh manager shared deletion', async () => {
    for (const options of [{}, { role: 'admin', connectionScope: 'WORKSPACE', connectionOwner: '' }]) {
      const f = fixture(options); expect((await f.request(`/api/v1/connections/${connectionId}`, undefined, 'DELETE')).status).toBe(200)
    }
  })
})
