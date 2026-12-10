import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { Auth } from '@weavz/core/auth'
import { createMockRuntime } from '../helpers'
import adminRoute from '../../src/routes/admin'
import type { AppBindings } from '../../src/routes/_helpers'

const orgId = '11111111-1111-4111-8111-111111111111', workspaceId = '22222222-2222-4222-8222-222222222222'
const path = '/api/v1/organizations/workspace-overview'
function fixture(result: unknown, role: string | null = 'member') {
  const execute = vi.fn(async () => result)
  const builder: any = { from: () => builder, leftJoin: () => builder, where: () => builder, limit: () => builder, then: (resolve: any, reject: any) => Promise.resolve([{ activeOrganizationId: orgId, role }]).then(resolve, reject) }
  const runtime = createMockRuntime(); runtime.db = { select: () => builder, execute } as any
  const auth = { api: { getSession: async () => ({ session: { id: 'fixture-session', activeOrganizationId: 'cached-other-org' }, user: { id: 'random-auth-user' } }) } } as unknown as Auth
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', auth); await next() }); app.route('/', adminRoute)
  return { app, execute }
}
describe('dashboard workspace overview', () => {
  it.each(['node-postgres', 'postgres-js'])('normalizes %s aggregate results with one statement', async driver => {
    const rows = [{ workspaceId, connections: '12', integrations: 3, needsConnection: '1', mcpServers: 2, triggers: 4, partials: 5 }]
    const f = fixture(driver === 'node-postgres' ? { rows } : rows)
    const response = await f.app.request(path)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ summaries: { [workspaceId]: { connections: 12, integrations: 3, needsConnection: 1, mcpServers: 2, triggers: 4, partials: 5 } } })
    expect(f.execute).toHaveBeenCalledTimes(1)
  })
  it('returns an empty mapping for organizations without workspaces', async () => {
    const response = await fixture({ rows: [] }).app.request(path)
    expect(await response.json()).toEqual({ summaries: {} })
  })
  it('does not aggregate after a fresh membership removal', async () => {
    const f = fixture({ rows: [] }, null)
    expect((await f.app.request(path)).status).toBe(403); expect(f.execute).not.toHaveBeenCalled()
  })
  it('surfaces aggregate failure without presenting fabricated zero summaries', async () => {
    const f = fixture({ rows: [] }); f.execute.mockRejectedValueOnce(new Error('fixture database unavailable'))
    f.app.onError((_error, c) => c.json({ error: 'Summary unavailable' }, 500))
    const response = await f.app.request(path)
    expect(response.status).toBe(500); expect(await response.json()).not.toHaveProperty('summaries')
  })
  it('keeps this organization/session route out of the customer OpenAPI source', () => {
    expect(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8')).not.toContain('/api/v1/organizations/workspace-overview')
  })
})
