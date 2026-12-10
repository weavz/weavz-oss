import { Hono } from 'hono'
import { PgDialect } from 'drizzle-orm/pg-core'
import { mcpOAuthTokens } from '@weavz/core/db'
import { describe, expect, it } from 'vitest'
import internalRoute from '../../src/routes/internal'
import { hashToken } from '../../src/lib/mcp/protocol'
import type { AppBindings } from '../../src/routes/_helpers'
import { createMockRuntime } from '../helpers'

const resource = 'http://localhost:3000/mcp/weavz'
const refreshToken = 'mcpr_refresh_rotation_fixture'

async function fixture(options: { concurrentRead?: boolean; failInsert?: boolean } = {}) {
  const runtime = createMockRuntime()
  const server = { id: '550e8400-e29b-41d4-a716-446655440001', authMode: 'oauth', settings: { connector: { enabled: true } }, suspendedAt: null }
  const original = {
    id: '550e8400-e29b-41d4-a716-446655440002', orgId: '550e8400-e29b-41d4-a716-446655440003',
    mcpServerId: server.id, workspaceId: '550e8400-e29b-41d4-a716-446655440004',
    endUserId: '550e8400-e29b-41d4-a716-446655440005', scopes: ['mcp:tools', 'mcp:code'],
    tokenHash: await hashToken(refreshToken), tokenPrefix: refreshToken.slice(0, 12),
    expiresAt: new Date(Date.now() + 86_400_000), revokedAt: null as Date | null,
  }
  const tokens: Array<Record<string, any>> = [original]
  const predicates: string[] = []
  const dialect = new PgDialect()
  let reads = 0
  let releaseRead!: () => void
  const readBarrier = new Promise<void>(resolve => { releaseRead = resolve })
  let previousTransaction = Promise.resolve()
  let failInsert = options.failInsert
  const db = {
    select: () => {
      let params: unknown[] = []
      const chain: Record<string, any> = {}
      chain.from = chain.innerJoin = chain.limit = () => chain
      chain.where = (condition: any) => { params = dialect.sqlToQuery(condition).params; return chain }
      chain.then = async (resolve: any, reject: any) => {
        const token = tokens.find(row => params.includes(row.tokenHash) && !row.revokedAt && row.expiresAt > new Date())
        const rows = token ? [{ token: structuredClone(token), server }] : []
        if (options.concurrentRead && reads < 2) {
          if (++reads === 2) releaseRead()
          await readBarrier
        }
        return Promise.resolve(rows).then(resolve, reject)
      }
      return chain
    },
    update: (table: unknown) => {
      expect(table).toBe(mcpOAuthTokens)
      let values: Record<string, unknown> = {}
      let params: unknown[] = []
      let sql = ''
      const chain: Record<string, any> = {}
      chain.set = (next: Record<string, unknown>) => { values = next; return chain }
      chain.where = (condition: any) => {
        const query = dialect.sqlToQuery(condition); params = query.params; sql = query.sql
        predicates.push(sql)
        return chain
      }
      chain.returning = async () => {
        // Model the database's atomic conditional UPDATE rather than allowing
        // the test fixture's earlier read to authorize a second rotation.
        const row = tokens.find(token => params.includes(token.id)
          && (!sql.includes('"revoked_at" is null') || !token.revokedAt)
          && token.expiresAt > new Date())
        if (!row) return []
        Object.assign(row, values)
        return [{ id: row.id }]
      }
      return chain
    },
    insert: (table: unknown) => ({ values: async (values: Record<string, unknown> | Record<string, unknown>[]) => {
      expect(table).toBe(mcpOAuthTokens)
      if (failInsert) { failInsert = false; throw new Error('fixture insert failed') }
      for (const value of Array.isArray(values) ? values : [values]) tokens.push({ ...value, id: `new-token-${tokens.length}`, revokedAt: null })
    } }),
    transaction: async (callback: (tx: any) => Promise<any>) => {
      let release!: () => void
      const preceding = previousTransaction
      previousTransaction = new Promise<void>(resolve => { release = resolve })
      await preceding
      const snapshot = structuredClone(tokens)
      try { return await callback(db) }
      catch (error) { tokens.splice(0, tokens.length, ...snapshot); throw error }
      finally { release() }
    },
  }
  runtime.db = db as any
  const app = new Hono<AppBindings>()
  app.use('*', async (c, next) => { c.set('runtime', runtime); await next() })
  app.onError((_error, c) => c.json({ error: 'fixture failure' }, 500))
  app.route('/', internalRoute)
  const refresh = (token = refreshToken, target = resource) => app.request('/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token, resource: target }),
  })
  return { refresh, tokens, original, predicates }
}

describe('public-client MCP refresh rotation', () => {
  it('rotates the refresh secret while preserving its workspace, end user, scopes and grant expiry', async () => {
    const { refresh, tokens, original, predicates } = await fixture()
    const response = await refresh()
    const body = await response.json() as any
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ token_type: 'Bearer', scope: 'mcp:tools mcp:code', resource })
    expect(body.access_token).toMatch(/^mcpo_/)
    expect(body.refresh_token).toMatch(/^mcpr_/)
    expect(body.refresh_token).not.toBe(refreshToken)
    expect(original.revokedAt).toBeInstanceOf(Date)
    expect(predicates[0]).toContain('"revoked_at" is null')
    expect(predicates[0]).toContain('"expires_at" >')
    expect(tokens[2]).toMatchObject({ orgId: original.orgId, mcpServerId: original.mcpServerId, workspaceId: original.workspaceId, endUserId: original.endUserId, scopes: original.scopes, expiresAt: original.expiresAt })
    expect(tokens[2].tokenHash).toBe(await hashToken(body.refresh_token))
    expect(JSON.stringify(tokens)).not.toContain(body.refresh_token)
    expect(JSON.stringify(tokens)).not.toContain(body.access_token)
    expect(response.headers.get('Cache-Control')).toContain('no-store')

    expect((await refresh()).status).toBe(400)
    expect((await refresh(body.refresh_token)).status).toBe(200)
  })

  it('allows exactly one winner when concurrent refresh requests read the same active token', async () => {
    const { refresh, tokens } = await fixture({ concurrentRead: true })
    const responses = await Promise.all([refresh(), refresh()])
    expect(responses.map(response => response.status).sort()).toEqual([200, 400])
    const rejected = responses.find(response => response.status === 400)!
    expect(await rejected.json()).toEqual({ error: 'invalid_grant' })
    expect(tokens).toHaveLength(3)
    expect(tokens.filter(token => token.revokedAt)).toHaveLength(1)
  })

  it('rolls back consumption when issuing the replacement pair fails', async () => {
    const { refresh, tokens } = await fixture({ failInsert: true })
    expect((await refresh()).status).toBe(500)
    expect(tokens).toHaveLength(1)
    expect(tokens[0].revokedAt).toBeNull()
    expect((await refresh()).status).toBe(200)
  })

  it('does not consume a valid refresh token for a different resource', async () => {
    const { refresh, tokens } = await fixture()
    expect(await (await refresh(refreshToken, 'https://other.example/mcp')).json()).toEqual({ error: 'invalid_target' })
    expect(tokens[0].revokedAt).toBeNull()
    expect((await refresh()).status).toBe(200)
  })

  it('rejects expired refresh tokens without issuing credentials', async () => {
    const { refresh, tokens } = await fixture()
    tokens[0].expiresAt = new Date(0)
    expect(await (await refresh()).json()).toEqual({ error: 'invalid_grant' })
    expect(tokens).toHaveLength(1)
  })
})
