import { describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'
import { PgDialect } from 'drizzle-orm/pg-core'
import { apiKeys, connections, connectSessions, mcpServers, triggerSources, workspaces } from '@weavz/core/db'
import { encryptObject } from '@weavz/core/crypto'
import { createApiKeySchema } from '../../src/schemas/api-keys'
import { createConnectionSchema } from '../../src/schemas/connections'
import { updateEndUserSchema } from '../../src/schemas/end-users'
import { addToolSchema } from '../../src/schemas/mcp'
import { createPartialSchema } from '../../src/schemas/partials'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const resourceId = '550e8400-e29b-41d4-a716-446655440002'
const serviceHeaders = { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG }
const keyHeaders = { Authorization: 'Bearer wvz_test_public_contract', 'Content-Type': 'application/json' }
const now = new Date('2026-11-01T12:00:00.000Z')
const connection = {
  id: resourceId, orgId: VALID_ORG, workspaceId: null, endUserId: null, oauthAppId: null,
  externalId: 'support', displayName: 'Support', integrationName: 'slack', authMethodKey: 'api_key',
  type: 'SECRET_TEXT', status: 'ACTIVE', scope: 'ORGANIZATION', createdAt: now, updatedAt: now,
  value: {}, suspendedAt: null,
}

function scopedRuntime(options: { orgScope?: boolean; missingWorkspaceIds?: boolean; resolvedConnection?: Record<string, unknown> } = {}) {
  const runtime = createMockRuntime()
  const queries: Array<{ table: unknown; sql: string; params: unknown[] }> = []
  const limits: number[] = []
  const mutations: Array<{ table: unknown; kind: string }> = []
  const key = {
    id: 'key-1', orgId: VALID_ORG, expiresAt: null,
    permissions: options.orgScope ? { scope: 'org' }
      : options.missingWorkspaceIds ? { scope: 'workspace' }
        : { scope: 'workspace', workspaceIds: [workspaceId] },
  }
  const dialect = new PgDialect()
  const chain = (selection?: Record<string, unknown>, table?: unknown, kind?: string) => {
    const result: Record<string, any> = {}
    result.from = (value: unknown) => { table = value; return result }
    for (const method of ['leftJoin', 'innerJoin', 'offset', 'orderBy', 'groupBy', 'set', 'values']) result[method] = () => result
    result.where = (condition: any) => {
      queries.push({ table, ...dialect.sqlToQuery(condition) })
      return result
    }
    result.limit = (limit: number) => { limits.push(limit); return result }
    const rows = () => {
      if (kind) return []
      if (table === apiKeys) return [key]
      if (table === workspaces) return selection?.total ? [{ total: 0 }] : [{ id: workspaceId }]
      if (table === connections) return options.resolvedConnection
        ? [options.resolvedConnection]
        : selection?.conn ? [{ conn: connection, euExternalId: null }] : [connection]
      if (table === mcpServers) return [{ id: resourceId, orgId: VALID_ORG, workspaceId: null, name: 'Legacy server', mode: 'TOOLS', authMode: 'oauth', endUserId: null, settings: {}, createdAt: now, updatedAt: now }]
      if (table === connectSessions) return [{
        id: resourceId, orgId: VALID_ORG, workspaceId: null, integrationName: 'openai',
        connectionName: 'Company account', externalId: 'company', connectionId: null,
        status: 'PENDING', error: null, createdAt: now, expiresAt: new Date('2030-01-01T00:00:00.000Z'),
      }]
      return []
    }
    result.returning = () => Promise.resolve(rows())
    result.then = (onResolve: any, onReject: any) => Promise.resolve(rows()).then(onResolve, onReject)
    result.catch = (onReject: any) => Promise.resolve(rows()).catch(onReject)
    return result
  }
  runtime.db = {
    select: (selection: Record<string, unknown>) => chain(selection),
    update: (table: unknown) => { if (table !== apiKeys) mutations.push({ table, kind: 'update' }); return chain(undefined, table, 'update') },
    insert: (table: unknown) => { mutations.push({ table, kind: 'insert' }); return chain(undefined, table, 'insert') },
    delete: (table: unknown) => { mutations.push({ table, kind: 'delete' }); return chain(undefined, table, 'delete') },
  } as any
  return { runtime, queries, mutations, limits }
}

describe('public API workspace boundaries', () => {
  it.each(['GET', 'DELETE'])('rejects %s of an organization-wide connection by a workspace key', async method => {
    const { runtime, mutations } = scopedRuntime()
    const path = method === 'GET' ? `/api/v1/connections?id=${resourceId}` : `/api/v1/connections/${resourceId}`
    const response = await createTestApp(runtime).request(path, { method, headers: keyHeaders })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SCOPE_DENIED' })
    expect(mutations).toEqual([])
  })

  it('rejects organization-wide connection creation before storing credentials', async () => {
    const { runtime, mutations } = scopedRuntime()
    const response = await createTestApp(runtime).request('/api/v1/connections', {
      method: 'POST', headers: keyHeaders,
      body: JSON.stringify({ type: 'SECRET_TEXT', externalId: 'support', displayName: 'Support', integrationName: 'slack', secretText: 'test-key' }),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SCOPE_DENIED' })
    expect(mutations).toEqual([])
  })

  it.each(['GET', 'PATCH', 'DELETE', 'POST'])('rejects %s management of an organization-wide MCP server', async method => {
    const { runtime, mutations } = scopedRuntime()
    const path = `/api/v1/mcp/servers/${resourceId}${method === 'POST' ? '/regenerate-token' : ''}`
    const response = await createTestApp(runtime).request(path, {
      method, headers: keyHeaders, ...(method === 'PATCH' ? { body: JSON.stringify({ name: 'Changed' }) } : {}),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SCOPE_DENIED' })
    expect(mutations).toEqual([])
  })

  it.each(['/api/v1/connections', '/api/v1/mcp/servers'])('restricts %s list queries to allowed workspaces', async path => {
    const { runtime, queries } = scopedRuntime()
    const response = await createTestApp(runtime).request(path, { headers: keyHeaders })
    expect(response.status).toBe(200)
    const table = path.includes('connections') ? connections : mcpServers
    const resourceQueries = queries.filter(query => query.table === table)
    expect(resourceQueries).toHaveLength(2)
    for (const query of resourceQueries) {
      expect(query.params).toContain(workspaceId)
      expect(query.sql).not.toMatch(/workspace_id"\s+is null/i)
    }
  })

  it.each([
    ['/api/v1/connections', connections], ['/api/v1/mcp/servers', mcpServers], ['/api/v1/triggers', triggerSources],
  ])('fails closed listing %s with malformed persisted workspace permissions', async (path, table) => {
    const { runtime, queries } = scopedRuntime({ missingWorkspaceIds: true })
    const response = await createTestApp(runtime).request(path as string, { headers: keyHeaders })
    expect(response.status).toBe(200)
    const resourceQueries = queries.filter(query => query.table === table)
    expect(resourceQueries).toHaveLength(2)
    for (const query of resourceQueries) expect(query.sql).toContain('false')
  })

  it('preserves org-wide API access to an organization-wide connection', async () => {
    const { runtime } = scopedRuntime({ orgScope: true })
    const response = await createTestApp(runtime).request(`/api/v1/connections?id=${resourceId}`, { headers: keyHeaders })
    expect(response.status).toBe(200)
    const body = await response.json() as any
    expect(body.connection).toMatchObject({ id: resourceId, workspaceId: null })
    expect(body.connection).not.toHaveProperty('value')
  })

  it('does not let nullable permissions bypass API-key administration scope', async () => {
    const { runtime, mutations } = scopedRuntime()
    const response = await createTestApp(runtime).request('/api/v1/api-keys', {
      method: 'POST', headers: keyHeaders, body: JSON.stringify({ name: 'Escalation', permissions: null }),
    })
    expect(response.status).toBe(403)
    expect(mutations).toEqual([])
  })

  it('rejects workspace-key lookup of a legacy organization-wide connect session', async () => {
    const { runtime } = scopedRuntime()
    const response = await createTestApp(runtime).request(`/api/v1/connect/session/${resourceId}`, { headers: keyHeaders })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'SCOPE_DENIED' })
  })
})

describe('public pagination validation', () => {
  it.each(['/api/v1/end-users', '/api/v1/triggers', '/api/v1/partials'])('rejects malformed workspaceId at %s before database access', async path => {
    const runtime = createMockRuntime()
    const read = vi.spyOn(runtime.db, 'select').mockImplementation(() => { throw new Error('Invalid workspace UUID reached database') })
    const response = await createTestApp(runtime).request(`${path}?workspaceId=not-a-uuid`, { headers: serviceHeaders })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(read).not.toHaveBeenCalled()
  })

  it.each(['/api/v1/end-users', '/api/v1/triggers', '/api/v1/partials'])('preserves workspace-key denial and valid workspace reads at %s', async path => {
    const denied = scopedRuntime()
    const deniedResponse = await createTestApp(denied.runtime).request(`${path}?workspaceId=${resourceId}`, { headers: keyHeaders })
    expect(deniedResponse.status).toBe(403)
    expect(await deniedResponse.json()).toMatchObject({ code: 'SCOPE_DENIED' })
    expect(denied.queries.every(query => query.table === apiKeys)).toBe(true)

    const allowed = scopedRuntime()
    const allowedResponse = await createTestApp(allowed.runtime).request(`${path}?workspaceId=${workspaceId}`, { headers: keyHeaders })
    expect(allowedResponse.status).toBe(200)
    expect(allowed.queries.some(query => query.table === workspaces)).toBe(true)
  })

  it.each([
    ['/api/v1/connections?id=not-a-uuid', 'GET'], ['/api/v1/connections/not-a-uuid', 'DELETE'],
    ['/api/v1/api-keys/not-a-uuid', 'DELETE'], ['/api/v1/end-users/not-a-uuid', 'GET'],
    ['/api/v1/partials/not-a-uuid', 'GET'], ['/api/v1/mcp/servers/not-a-uuid', 'GET'],
    ['/api/v1/connect/session/not-a-uuid', 'GET'],
  ])('rejects malformed public resource IDs at %s before database access', async (path, method) => {
    const runtime = createMockRuntime()
    const read = vi.spyOn(runtime.db, 'select').mockImplementation(() => { throw new Error('Invalid UUID reached database') })
    const response = await createTestApp(runtime).request(path, { method, headers: serviceHeaders })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(read).not.toHaveBeenCalled()
  })

  it.each(['/api/v1/workspaces', '/api/v1/connections', '/api/v1/end-users', '/api/v1/triggers', '/api/v1/mcp/servers'])('rejects malformed pagination for %s before querying', async path => {
    for (const query of ['limit=abc', 'limit=-1', 'limit=0', 'limit=1.5', 'limit=', 'offset=-1', 'offset=oops', 'offset=9999999999999999999999']) {
      const runtime = createMockRuntime()
      const read = vi.spyOn(runtime.db, 'select').mockImplementation(() => { throw new Error('Invalid pagination reached database') })
      const response = await createTestApp(runtime).request(`${path}?workspaceId=${workspaceId}&${query}`, { headers: serviceHeaders })
      expect(response.status, `${path}?${query}`).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
      expect(read).not.toHaveBeenCalled()
    }
  })

  it('retains the maximum-page-size clamp for existing clients', async () => {
    const { runtime, limits } = scopedRuntime({ orgScope: true })
    const response = await createTestApp(runtime).request('/api/v1/workspaces?limit=500&offset=0', { headers: keyHeaders })
    expect(response.status).toBe(200)
    expect(limits).toContain(100)
    expect(limits).not.toContain(500)
  })
})

describe('public response and nullable input contracts', () => {
  it('resolves a connection with required timestamps and no credential material', async () => {
    const { runtime } = scopedRuntime({ orgScope: true })
    const encrypted = await encryptObject({ type: 'SECRET_TEXT', secret_text: 'must-not-leak' }, runtime.config.encryptionKey)
    const setup = scopedRuntime({ orgScope: true, resolvedConnection: { ...connection, workspaceId, value: encrypted } })
    const response = await createTestApp(setup.runtime).request('/api/v1/connections/resolve', {
      method: 'POST', headers: { ...serviceHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, integrationName: 'slack', externalId: 'support' }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as any
    expect(body.connection.createdAt).toBe(now.toISOString())
    expect(body.connection.updatedAt).toBe(now.toISOString())
    const spec = parse(readFileSync(resolve(__dirname, '../../openapi.yaml'), 'utf8'))
    for (const required of spec.components.schemas.Connection.required) expect(body.connection).toHaveProperty(required)
    expect(JSON.stringify(body)).not.toContain('must-not-leak')
    expect(body.connection).not.toHaveProperty('value')
  })

  it('accepts explicit null for documented nullable write fields', () => {
    expect(createApiKeySchema.parse({ name: 'Org key', permissions: null }).permissions).toBeNull()
    expect(updateEndUserSchema.parse({ displayName: null, email: null, metadata: null })).toEqual({ displayName: null, email: null, metadata: null })
    expect(createPartialSchema.parse({ workspaceId, integrationName: 'slack', name: 'Draft', description: null, actionName: null, triggerName: null })).toMatchObject({ description: null, actionName: null, triggerName: null })
    expect(addToolSchema.parse({ integrationName: 'slack', actionName: 'send_channel_message', description: null }).description).toBeNull()
  })

  it('clears nullable end-user fields through the actual PATCH handler', async () => {
    const row = { id: resourceId, orgId: VALID_ORG, workspaceId, externalId: 'customer-1', displayName: 'Customer', email: 'customer@example.com', metadata: { segment: 'paid' }, createdAt: now, updatedAt: now }
    const runtime = createMockRuntime({ selectResult: [row], updateResult: [{ ...row, displayName: null, email: null, metadata: null }] })
    const update = runtime.db.update.bind(runtime.db)
    const writes: unknown[] = []
    vi.spyOn(runtime.db, 'update').mockImplementation(((table: any) => {
      const query = update(table) as any
      const set = query.set.bind(query)
      query.set = (value: unknown) => { writes.push(value); return set(value) }
      return query
    }) as any)
    const response = await createTestApp(runtime).request(`/api/v1/end-users/${resourceId}`, {
      method: 'PATCH', headers: { ...serviceHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: null, email: null, metadata: null }),
    })
    expect(response.status).toBe(200)
    expect(writes).toEqual([expect.objectContaining({ displayName: null, email: null, metadata: null })])
    expect(await response.json()).toMatchObject({ endUser: { displayName: null, email: null, metadata: null } })
  })

  it('preserves workspace-key resolution of shared fallback credentials without exposing their value', async () => {
    const setup = scopedRuntime()
    const encrypted = await encryptObject({ type: 'SECRET_TEXT', secret_text: 'must-not-leak' }, setup.runtime.config.encryptionKey)
    const { runtime } = scopedRuntime({ resolvedConnection: { ...connection, value: encrypted } })
    const response = await createTestApp(runtime).request('/api/v1/connections/resolve', {
      method: 'POST', headers: keyHeaders,
      body: JSON.stringify({ workspaceId, integrationName: 'slack', externalId: 'support' }),
    })
    expect(response.status).toBe(200)
    const body = await response.json() as any
    expect(body.connection).toMatchObject({ id: resourceId, workspaceId: null, createdAt: now.toISOString() })
    expect(JSON.stringify(body)).not.toContain('must-not-leak')
    expect(body.connection).not.toHaveProperty('value')
  })

  it('rejects end-user identities without their workspace instead of creating a shared connection', () => {
    const base = { type: 'SECRET_TEXT', externalId: 'support', displayName: 'Support', integrationName: 'slack', secretText: 'test-key' }
    expect(createConnectionSchema.safeParse({ ...base, endUserId: 'customer-1' }).success).toBe(false)
    expect(createConnectionSchema.safeParse({ ...base, scope: 'WORKSPACE' }).success).toBe(false)
    expect(createConnectionSchema.safeParse({ ...base, scope: 'USER', workspaceId }).success).toBe(false)
    expect(createConnectionSchema.safeParse({ ...base, scope: 'USER', workspaceId, endUserId: 'customer-1' }).success).toBe(true)
  })

  it('uses OpenAPI 3.1 null types and documents existing response fields', () => {
    const spec = parse(readFileSync(resolve(__dirname, '../../openapi.yaml'), 'utf8'))
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object') return
      expect(value).not.toHaveProperty('nullable')
      for (const child of Object.values(value)) walk(child)
    }
    walk(spec)
    expect(spec.components.schemas.Connection.properties.workspaceId.type).toContain('null')
    expect(spec.components.schemas.Connection.properties.status.enum).toContain('EXPIRED')
    expect(spec.components.schemas.WorkspaceIntegration.properties.connectionExternalId.type).toContain('null')
    expect(spec.components.schemas.TriggerSource.properties.lastDelivery.type).toContain('null')
  })

  it('keeps documented operations synchronized with public route registrations', () => {
    const apiRoot = resolve(__dirname, '../../')
    const spec = parse(readFileSync(resolve(apiRoot, 'openapi.yaml'), 'utf8'))
    const actual = new Set<string>()
    for (const file of readdirSync(resolve(apiRoot, 'src/routes'))) {
      if (!file.endsWith('.ts')) continue
      const source = readFileSync(resolve(apiRoot, 'src/routes', file), 'utf8')
      for (const match of source.matchAll(/(?:route|app)\.(get|post|put|patch|delete)\(['"`]([^'"`]+)['"`]/g)) actual.add(`${match[1]} ${match[2].replace(/:([\w]+)/g, '{$1}')}`)
    }
    for (const [path, operations] of Object.entries(spec.paths)) {
      for (const method of Object.keys(operations as object).filter(method => ['get', 'post', 'put', 'patch', 'delete'].includes(method))) {
        expect(actual.has(`${method} ${path}`), `${method} ${path}`).toBe(true)
      }
    }
  })
})
