import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { apiKeys, approvalPolicies, mcpServers, mcpOAuthTokens, workspaces } from '@weavz/core/db'
import { hashToken, validateMcpAuth } from '../../src/lib/mcp/protocol'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const serverId = '550e8400-e29b-41d4-a716-446655440002'
const keyId = '550e8400-e29b-41d4-a716-446655440003'
const staticToken = 'mcp_static_management_boundary_fixture'
const oauthToken = 'mcpo_oauth_management_boundary_fixture'
async function fixture() {
  const runtime = createMockRuntime()
  const server = { id: serverId, orgId: VALID_ORG, workspaceId, name: 'Fixture MCP', mode: 'CODE', authMode: 'oauth_and_bearer', settings: { connector: { enabled: true } }, bearerTokenHash: await hashToken(staticToken), endUserId: 'end-user', suspendedAt: null }
  const token = { id: 'oauth-token', orgId: VALID_ORG, workspaceId, mcpServerId: serverId, endUserId: 'end-user', tokenHash: await hashToken(oauthToken), scopes: ['mcp:tools', 'mcp:code'], revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }
  const reads: unknown[] = []; const writes: unknown[] = []; const dialect = new PgDialect()
  const chain = (operation: string, initialTable?: unknown) => {
    let table = initialTable; let params: unknown[] = []; let values: any = {}
    const builder: Record<string, any> = {}
    builder.from = (next: unknown) => { table = next; return builder }
    builder.innerJoin = builder.leftJoin = builder.limit = builder.orderBy = () => builder
    builder.where = (where: any) => { params = dialect.sqlToQuery(where).params; return builder }
    builder.set = builder.values = (next: unknown) => { values = next; return builder }
    const result = () => {
      if (operation !== 'select') { writes.push({ table, values }); return [{ id: keyId, orgId: VALID_ORG, workspaceId, ...values }] }
      reads.push(table)
      if (table === mcpServers) return params.includes(server.bearerTokenHash) || params.includes(server.id) ? [server] : []
      if (table === mcpOAuthTokens) return params.includes(token.tokenHash) ? [{ server, token }] : []
      if (table === workspaces) return [{ id: workspaceId, orgId: VALID_ORG }]
      if (table === approvalPolicies) return [{ id: 'policy', orgId: VALID_ORG, workspaceId }]
      if (table === apiKeys) return []
      return []
    }
    builder.returning = () => Promise.resolve(result())
    builder.then = (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject)
    return builder
  }
  runtime.db = { select: () => chain('select'), update: (table: unknown) => chain('update', table), insert: (table: unknown) => chain('insert', table), delete: (table: unknown) => chain('delete', table) } as any
  return { runtime, app: createTestApp(runtime), reads, writes }
}

describe('MCP credentials are limited to the protocol', () => {
  it.each([staticToken, oauthToken])('rejects %s before management, delegation or action mutation', async token => {
    const operations = [
      { path: '/api/v1/api-keys', method: 'POST', body: { name: 'Escalated key', permissions: { scope: 'org', approvals: { decide: true } } } },
      { path: `/api/v1/api-keys/${keyId}`, method: 'DELETE' },
      { path: '/api/v1/approval-policies', method: 'POST', body: { name: 'Bypass rule', workspaceId } },
      { path: '/api/v1/approval-policies/policy', method: 'PATCH', body: { enabled: false } },
      { path: '/api/v1/actions/execute', method: 'POST', body: { workspaceId, integrationName: 'computer-control', actionName: 'start_session', input: {} } },
    ]
    for (const operation of operations) {
      const f = await fixture()
      const response = await f.app.request(operation.path, { method: operation.method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(operation.body ? { body: JSON.stringify(operation.body) } : {}) })
      expect(response.status, `${operation.method} ${operation.path}`).toBe(token === staticToken ? 403 : 401)
      expect(f.writes).toEqual([])
      expect(f.reads).not.toContain(apiKeys)
      expect(f.reads).not.toContain(approvalPolicies)
      expect(f.reads).not.toContain(workspaces)
    }
  })
  it.each([staticToken, oauthToken])('retains actual valid %s protocol authentication and both MCP endpoints', async token => {
    const f = await fixture()
    expect((await validateMcpAuth(f.runtime.db, serverId, token))?.server.id).toBe(serverId)
    for (const path of ['/mcp/weavz', `/mcp/srv_${serverId}`]) {
      const response = await f.app.request(path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'Boundary fixture', version: '1' } } }) })
      expect(response.status, path).toBe(200)
      expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'weavz' } } })
    }
  })
})
