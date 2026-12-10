import { Hono } from 'hono'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'
import { requireSessionEndUserCapability, requireSessionEndUserManagement } from '../../src/lib/end-users/authority'
import type { AppBindings } from '../../src/routes/_helpers'

const orgId = 'org-one', workspaceId = 'workspace-one', endUserId = 'end-user-one', userId = 'random-auth-user'
const session = { authMethod: 'session', orgId, userId, role: 'owner' }
function fixture(auth: any = session, linked: string | null = userId, row = { id: endUserId, orgId, workspaceId }) {
  const queries: unknown[][] = []
  const select = vi.fn((columns: Record<string, unknown>) => {
    expect(Object.keys(columns)).toEqual(['authUserId'])
    const query: any = { from: () => query, where: (condition: any) => {
      const { params } = new PgDialect().sqlToQuery(condition); queries.push(params)
      query.rows = params[0] === row.id && params[1] === row.orgId && params[2] === row.workspaceId ? [{ authUserId: linked }] : []
      return query
    }, limit: () => query, then: (resolve: any, reject: any) => Promise.resolve(query.rows).then(resolve, reject) }
    return query
  })
  const app = new Hono<AppBindings>()
  app.post('/:operation', async c => {
    c.set('orgId', orgId); c.set('authContext', auth)
    c.set('runtime', { db: { select }, config: { publicUrl: 'https://platform.example.com', dashboardUrl: 'https://dashboard.example.com' } } as any)
    const denied = c.req.param('operation') === 'management' ? requireSessionEndUserManagement(c)
      : await requireSessionEndUserCapability(c, { workspaceId, endUserId })
    return denied || c.json({ allowed: true })
  })
  const request = (operation = 'capability', headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' }) => app.request('/' + operation, { method: 'POST', headers })
  return { request, select, queries }
}
describe('session end-user management and capability authority', () => {
  it.each(['owner', 'admin', 'member'])('never lets a %s impersonate a foreign auth-linked person', async role => {
    const f = fixture({ ...session, role }, 'foreign-auth-user')
    const response = await f.request()
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'END_USER_ACCESS_DENIED' })
    expect(f.queries).toEqual([[endUserId, orgId, workspaceId]])
  })
  it('allows an exact owned identity for a member', async () => {
    expect((await fixture({ ...session, role: 'member' }).request()).status).toBe(200)
  })
  it.each(['owner', 'member, admin'])('allows explicit unlinked-customer delegation for a fresh %s', async role => {
    expect((await fixture({ ...session, role }, null).request()).status).toBe(200)
  })
  it('denies members both shared identity management and unlinked-customer delegation', async () => {
    const f = fixture({ ...session, role: 'member' }, null)
    expect((await f.request()).status).toBe(403)
    expect((await f.request('management')).status).toBe(403)
  })
  it.each(['api_key', 'service_key'])('preserves %s delegation without session-only identity or CSRF queries', async authMethod => {
    const f = fixture({ orgId, authMethod }, 'foreign-auth-user')
    expect((await f.request('capability', {})).status).toBe(200)
    expect((await f.request('management', {})).status).toBe(200)
    expect(f.select).not.toHaveBeenCalled()
  })
  it.each([{ id: 'foreign-id', orgId, workspaceId }, { id: endUserId, orgId: 'foreign-org', workspaceId }, { id: endUserId, orgId, workspaceId: 'foreign-workspace' }])('fails closed for an identity outside the exact target: %j', async row => {
    expect((await fixture(session, userId, row).request()).status).toBe(403)
  })
  it('requires same-origin intent before capability lookup and manager writes', async () => {
    for (const headers of [{}, { Origin: 'https://foreign.example', 'X-Requested-With': 'XMLHttpRequest' }, { Referer: 'invalid' }]) {
      const f = fixture()
      expect((await f.request('capability', headers)).status).toBe(403)
      expect((await f.request('management', headers)).status).toBe(403)
      expect(f.select).not.toHaveBeenCalled()
    }
    expect((await fixture().request('capability', { Referer: 'https://dashboard.example.com/end-users' })).status).toBe(200)
  })
})
