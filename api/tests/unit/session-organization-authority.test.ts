import { Hono } from 'hono'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createAuthMiddleware } from '@weavz/core/auth'
import { sessions, members } from '@weavz/core/db'
import { describe, expect, it } from 'vitest'
import { createMockRuntime } from '../helpers'

function fixture() {
  const runtime = createMockRuntime()
  const cookie = { user: { id: 'auth-user-non-uuid' }, session: { id: 'session-current', activeOrganizationId: 'cookie-org', role: 'owner' } }
  const session = { id: 'session-current', userId: cookie.user.id, activeOrganizationId: 'db-org', expiresAt: new Date(Date.now() + 60_000) }
  let membership: { organizationId: string; userId: string; role: string } | null = { organizationId: 'db-org', userId: cookie.user.id, role: 'admin' }
  const queries: Array<{ sql: string; params: unknown[]; join: string }> = []
  const dialect = new PgDialect()
  runtime.db = { select: () => {
    let condition: { sql: string; params: any[] } = { sql: '', params: [] }; let join = ''
    const chain: Record<string, any> = {}
    chain.from = (table: unknown) => { expect(table).toBe(sessions); return chain }
    chain.leftJoin = (table: unknown, on: any) => { expect(table).toBe(members); join = dialect.sqlToQuery(on).sql; return chain }
    chain.where = (where: any) => { condition = dialect.sqlToQuery(where); return chain }
    chain.limit = () => chain
    chain.then = (resolve: any, reject: any) => {
      queries.push({ ...condition, join })
      let match = true
      for (const [column, field] of [['id', 'id'], ['user_id', 'userId']] as const) {
        const predicate = condition.sql.match(new RegExp(`"sessions"\\."${column}" = \\$(\\d+)`))
        if (predicate && session[field] !== condition.params[Number(predicate[1]) - 1]) match = false
      }
      const expiry = condition.sql.match(/"sessions"\."expires_at" > \$(\d+)/)
      if (expiry && session.expiresAt <= new Date(condition.params[Number(expiry[1]) - 1])) match = false
      const role = membership?.organizationId === session.activeOrganizationId && membership?.userId === session.userId ? membership.role : null
      return Promise.resolve(match ? [{ activeOrganizationId: session.activeOrganizationId, role }] : []).then(resolve, reject)
    }
    return chain
  } } as any
  const app = new Hono<any>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', { api: { getSession: async () => cookie } }); await next() })
  app.get('/protected', createAuthMiddleware(), c => c.json(c.get('authContext')))
  return { app, session, cookie, queries, setMembership: (next: typeof membership) => { membership = next } }
}

describe('fresh session organization authority', () => {
  it('uses DB organization and membership role instead of cached cookie values in one query', async () => {
    const f = fixture(); const response = await f.app.request('/protected')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ orgId: 'db-org', userId: 'auth-user-non-uuid', role: 'admin', authMethod: 'session' })
    expect(f.queries).toHaveLength(1)
    expect(f.queries[0].join).toContain('"members"."organization_id" = "sessions"."active_organization_id"')
    expect(f.queries[0].join).toContain('"members"."user_id" = "sessions"."user_id"')
  })
  it('observes a role change on the next request without waiting for cookie expiry', async () => {
    const f = fixture(); expect((await (await f.app.request('/protected')).json() as any).role).toBe('admin')
    f.setMembership({ organizationId: 'db-org', userId: f.session.userId, role: 'member' })
    expect((await (await f.app.request('/protected')).json() as any).role).toBe('member')
  })
  it('rejects a removed member with an otherwise valid cached session', async () => {
    const f = fixture(); f.setMembership(null)
    expect((await f.app.request('/protected')).status).toBe(403)
  })
  it('binds the database session to the authenticated user', async () => {
    const f = fixture(); f.cookie.user.id = 'different-user'
    expect((await f.app.request('/protected')).status).toBe(401)
  })
  it('rejects an expired database session despite cookie cache', async () => {
    const f = fixture(); f.session.expiresAt = new Date(0)
    expect((await f.app.request('/protected')).status).toBe(401)
  })
  it('rejects an unknown database session identifier', async () => {
    const f = fixture(); f.cookie.session.id = 'unknown-session'
    expect((await f.app.request('/protected')).status).toBe(401)
  })
})
