import { afterEach, describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import { approvalPolicies, approvalRequests, approvalDecisions, approvalReceipts, workspaces, members, sessions, apiKeys, endUsers } from '@weavz/core/db'
import { approvalPolicyUpdateSchema } from '@weavz/core/approvals'
import { createMockRuntime, createTestApp, VALID_ORG, VALID_USER } from '../helpers'

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const otherWorkspace = '550e8400-e29b-41d4-a716-446655440002'
const headers = { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG, 'Content-Type': 'application/json' }
const dialect = new PgDialect()
const now = new Date()
function approval(id: string, extra: Record<string, any> = {}) {
  return { id, orgId: VALID_ORG, workspaceId, policyId: 'policy', status: 'pending', source: 'rest',
    integrationName: 'slack', integrationAlias: 'chat', actionName: 'send_message', endUserId: null,
    partialIds: [], enforcedKeys: [], riskReasons: [], redactedPaths: [], inputPreview: {}, inputHash: 'digest',
    approverSpec: [{ type: 'org_role', roles: ['owner', 'admin'] }], approvalAccessMode: 'dashboard_and_hosted_link',
    defaultOnTimeout: 'expire', expiresAt: new Date(now.getTime() + 3600000), createdAt: now, updatedAt: now, ...extra }
}
function fixture(options: { rows?: ReturnType<typeof approval>[]; role?: string | null; policy?: Record<string, any>; endUserAuthId?: string } = {}) {
  const runtime = createMockRuntime()
  const rows = options.rows || [approval('apr_fixture')]
  const policy = options.policy || { id: 'policy', orgId: VALID_ORG, workspaceId, enabled: true }
  const reads: Array<{ table: unknown; sql: string; params: any[] }> = []
  const writes: Array<{ table: unknown; values: Record<string, any> }> = []
  function matches(row: Record<string, any>, sql: string, params: any[]) {
    const history = sql.includes('"status" <>') && sql.includes('"expires_at" <=')
    if (history && row.status === 'pending' && row.expiresAt > new Date()) return false
    for (const [column, field] of [['org_id', 'orgId'], ['workspace_id', 'workspaceId'], ['id', 'id'], ['status', 'status']]) {
      if (history && field === 'status') continue
      for (const filter of sql.matchAll(new RegExp(`\\."${column}" (=|<>) \\$(\\d+)`, 'g'))) {
        const value = params[Number(filter[2]) - 1]
        if (filter[1] === '=' && row[field] !== value) return false
        if (filter[1] === '<>' && row[field] === value) return false
      }
    }
    const expiry = sql.match(/\."expires_at" > \$(\d+)/)
    if (expiry && row.expiresAt <= new Date(params[Number(expiry[1]) - 1])) return false
    const cursor = sql.match(/\."created_at" < \$(\d+)/)
    if (cursor) {
      const before = new Date(params[Number(cursor[1]) - 1])
      const id = sql.match(/\."id" < \$(\d+)/)!
      if (!(row.createdAt < before || (row.createdAt.getTime() === before.getTime() && row.id < params[Number(id[1]) - 1]))) return false
    }
    return true
  }
  const chain = (operation: string, table?: unknown) => {
    let query = { sql: '', params: [] as any[] }; let values: Record<string, any> = {}; let limit = Infinity
    const builder: Record<string, any> = {}
    builder.from = (value: unknown) => { table = value; return builder }
    builder.where = (sql: any) => { query = dialect.sqlToQuery(sql); if (operation === 'select') reads.push({ table, ...query }); return builder }
    builder.limit = (value: number) => { limit = value; return builder }
    builder.orderBy = builder.leftJoin = () => builder
    builder.values = builder.set = (value: Record<string, any>) => { values = value; writes.push({ table, values }); return builder }
    const result = () => {
      if (operation === 'insert') return [{ id: 'receipt', ...values }]
      if (table === sessions) return [{ activeOrganizationId: VALID_ORG, role: options.role === null ? null : options.role || 'member' }]
      if (table === members) return options.role === null ? [] : [{ role: options.role || 'member' }]
      if (table === workspaces) return [{ id: workspaceId }]
      if (table === endUsers) return options.endUserAuthId && query.params.includes(options.endUserAuthId) ? [{ id: 'end-user' }] : []
      if (table === apiKeys) return [{ id: '550e8400-e29b-41d4-a716-446655440020', orgId: VALID_ORG, permissions: { scope: 'org', approvals: { decide: true } }, expiresAt: null }]
      if (table === approvalPolicies) { if (operation === 'update') Object.assign(policy, values); return [policy] }
      if (table === approvalRequests) {
        const selected = rows.filter(row => matches(row, query.sql, query.params)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).slice(0, limit)
        if (operation === 'update') selected.forEach(row => Object.assign(row, values))
        return selected
      }
      return []
    }
    builder.returning = () => Promise.resolve(result())
    builder.then = (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject)
    return builder
  }
  const db = { select: () => chain('select'), update: (table: unknown) => chain('update', table), insert: (table: unknown) => chain('insert', table), delete: (table: unknown) => chain('delete', table), transaction: async (callback: (tx: unknown) => unknown) => callback(db) }
  runtime.db = db as any
  const auth = { api: { getSession: async () => ({ user: { id: VALID_USER }, session: { id: 'session' } }) } } as any
  return { app: createTestApp(runtime, { auth }), reads, writes, policy }
}
afterEach(() => vi.restoreAllMocks())

describe('approval policy PATCH preservation', () => {
  it('does not apply create defaults to omitted PATCH fields', () => {
    expect(approvalPolicyUpdateSchema.parse({ enabled: false })).toEqual({ enabled: false })
    expect(approvalPolicyUpdateSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' })
    expect(approvalPolicyUpdateSchema.parse({})).toEqual({})
  })
  it('changes enabled without erasing configured scopes, conditions, reviewers or metadata', async () => {
    const policy = { id: 'policy', orgId: VALID_ORG, workspaceId, enabled: true, priority: 0, decision: 'block', sources: ['mcp_code'], integrationAliases: ['billing'], approvers: [{ type: 'dashboard_user', userIds: ['reviewer'] }], rules: { custom: 'preserved' }, metadata: { customer: 'retained' } }
    const f = fixture({ policy })
    const response = await f.app.request('/api/v1/approval-policies/policy', { method: 'PATCH', headers, body: JSON.stringify({ enabled: false }) })
    expect(response.status).toBe(200)
    expect(f.writes.find(write => write.table === approvalPolicies)?.values).toEqual({ enabled: false, updatedAt: expect.any(Date) })
    expect(f.policy).toMatchObject({ ...policy, enabled: false })
  })
  it('supports an explicit move to all workspaces for an org-wide caller', async () => {
    const f = fixture()
    expect((await f.app.request('/api/v1/approval-policies/policy', { method: 'PATCH', headers, body: '{"workspaceId":null}' })).status).toBe(200)
    expect(f.policy.workspaceId).toBeNull()
  })
})

describe('session approval and key management authority', () => {
  it.each(['owner', 'admin', 'owner,admin', 'member, admin', 'member'])('checks fresh %s membership for policy and API key mutations', async role => {
    const keyId = '550e8400-e29b-41d4-a716-446655440020'
    const operations = [
      { path: '/api/v1/approval-policies', method: 'POST', data: { name: 'Ask before send', workspaceId }, success: 201 },
      { path: '/api/v1/approval-policies/policy', method: 'PATCH', data: { enabled: false }, success: 200 },
      { path: '/api/v1/approval-policies/policy', method: 'DELETE', success: 200 },
      { path: '/api/v1/api-keys', method: 'POST', data: { name: 'Delegate reviews', permissions: { scope: 'org', approvals: { decide: true } } }, success: 201 },
      { path: `/api/v1/api-keys/${keyId}`, method: 'DELETE', success: 200 },
    ]
    for (const operation of operations) {
      const f = fixture({ role })
      const response = await f.app.request(operation.path, { method: operation.method, headers: { 'Content-Type': 'application/json' }, ...(operation.data ? { body: JSON.stringify(operation.data) } : {}) })
      expect(response.status, `${role}: ${operation.method} ${operation.path}`).toBe(role === 'member' ? 403 : operation.success)
      if (role === 'member') { expect(await response.json()).toMatchObject({ code: 'ORG_MANAGER_REQUIRED' }); expect(f.writes).toEqual([]) }
    }
  })
})

describe('approval inbox and keyset pagination', () => {
  it('finds pending work older than more than 100 history records', async () => {
    const rows = [...Array.from({ length: 110 }, (_, index) => approval(`history-${index}`, { status: 'approved', createdAt: new Date(now.getTime() + index + 1) })), approval('pending-old')]
    const response = await fixture({ rows }).app.request('/api/v1/approvals?status=pending&limit=100', { headers })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ approvals: [{ id: 'pending-old' }], nextCursor: null })
  })
  it('paginates tied timestamps without duplicates or another workspace', async () => {
    const f = fixture({ rows: [approval('apr_c'), approval('apr_b'), approval('apr_a'), approval('apr_z', { workspaceId: otherWorkspace })] })
    const first = await (await f.app.request(`/api/v1/approvals?workspaceId=${workspaceId}&status=pending&limit=2`, { headers })).json() as any
    expect(first.approvals.map((row: any) => row.id)).toEqual(['apr_c', 'apr_b'])
    const second = await (await f.app.request(`/api/v1/approvals?workspaceId=${workspaceId}&status=pending&limit=2&cursor=${first.nextCursor}`, { headers })).json() as any
    expect(second.approvals.map((row: any) => row.id)).toEqual(['apr_a'])
    expect(second.nextCursor).toBeNull()
  })
  it('filters terminal history on the server and excludes overdue work from the active inbox', async () => {
    const f = fixture({ rows: [approval('pending'), approval('overdue', { expiresAt: new Date(0) }), approval('done', { status: 'consumed' })] })
    const pending = await (await f.app.request('/api/v1/approvals?status=pending', { headers })).json() as any
    expect(pending.approvals.map((row: any) => row.id)).toEqual(['pending'])
    const history = await (await f.app.request('/api/v1/approvals?status=history', { headers })).json() as any
    expect(history.approvals.map((row: any) => row.id).sort()).toEqual(['done', 'overdue'])
    expect(history.approvals.find((row: any) => row.id === 'overdue').status).toBe('expired')
  })
  it('rejects malformed cursors before querying approvals', async () => {
    const f = fixture()
    expect((await f.app.request('/api/v1/approvals?cursor=not-a-valid-cursor', { headers })).status).toBe(400)
    expect(f.reads.filter(read => read.table === approvalRequests)).toEqual([])
  })
})

describe('reviewer authority and expiration', () => {
  it.each(['approve', 'reject', 'cancel'])('denies members outside configured reviewer roles on %s', async decision => {
    const f = fixture({ role: 'member' })
    const response = await f.app.request(`/api/v1/approvals/apr_fixture/${decision}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'APPROVAL_REVIEWER_REQUIRED' })
    expect(f.writes).toEqual([])
  })
  it.each(['owner', 'owner,admin', 'member, admin'])('lets an authorized %s decide and issues one receipt', async role => {
    const f = fixture({ role })
    expect((await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(200)
    expect(f.writes.filter(write => write.table === approvalReceipts)).toHaveLength(1)
    expect(f.writes.filter(write => write.table === approvalDecisions)).toHaveLength(1)
  })
  it('does not treat a combined role as an unconfigured reviewer role', async () => {
    const f = fixture({ role: 'owner,admin', rows: [approval('apr_fixture', { approverSpec: [{ type: 'org_role', roles: ['member'] }] })] })
    const response = await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(403)
    expect(f.writes).toEqual([])
  })
  it('retains explicitly delegated API-key decision authority', async () => {
    const f = fixture({ role: null })
    expect((await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { Authorization: 'Bearer wvz_fixture', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(200)
  })
  it('allows an explicitly selected dashboard user', async () => {
    const f = fixture({ role: 'member', rows: [approval('apr_fixture', { approverSpec: [{ type: 'dashboard_user', userIds: [VALID_USER] }] })] })
    expect((await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(200)
  })
  it.each([
    { label: 'removed member', role: null, extra: {}, expected: 403 },
    { label: 'hosted-link-only rule', role: 'owner', extra: { approvalAccessMode: 'hosted_link_only' }, expected: 403 },
    { label: 'a different named reviewer', role: 'owner', extra: { approverSpec: [{ type: 'dashboard_user', userIds: ['another-user'] }] }, expected: 403 },
    { label: 'legacy unspecified reviewers', role: 'member', extra: { approverSpec: [] }, expected: 200 },
  ])('checks live access for $label in both detail and decisions', async ({ role, extra, expected }) => {
    const f = fixture({ role, rows: [approval('apr_fixture', extra)] })
    const detailResponse = await f.app.request('/api/v1/approvals/apr_fixture')
    const detail = await detailResponse.json() as any
    if (role === null) expect(detailResponse.status).toBe(403)
    else expect(detail.approval.reviewAccess.canDecide).toBe(expected === 200)
    const response = await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(expected)
  })
  it.each([VALID_USER, 'another-user'])('checks end-user reviewer ownership for %s', async endUserAuthId => {
    const f = fixture({ role: 'member', endUserAuthId, rows: [approval('apr_fixture', { endUserId: 'end-user', approverSpec: [{ type: 'end_user' }] })] })
    const response = await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(endUserAuthId === VALID_USER ? 200 : 403)
  })
  it.each(['approved', 'rejected', 'expired', 'canceled', 'consumed'])('cannot issue another permission for an already %s request', async status => {
    const f = fixture({ rows: [approval('apr_fixture', { status })] })
    const response = await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers, body: '{}' })
    expect(response.status).toBe(409)
    expect(f.writes.filter(write => write.table === approvalReceipts)).toHaveLength(0)
  })
  it('cannot approve an overdue pending request or issue an execution receipt', async () => {
    const f = fixture({ rows: [approval('apr_fixture', { expiresAt: new Date(0) })] })
    const response = await f.app.request('/api/v1/approvals/apr_fixture/approve', { method: 'POST', headers, body: '{}' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'APPROVAL_EXPIRED' })
    expect(f.writes.filter(write => write.table === approvalReceipts)).toHaveLength(0)
  })
  it.each(['expire', 'reject'])('settles overdue detail with the configured timeout: %s', async defaultOnTimeout => {
    const f = fixture({ rows: [approval('apr_fixture', { expiresAt: new Date(0), defaultOnTimeout })] })
    const response = await f.app.request('/api/v1/approvals/apr_fixture', { headers })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ approval: { status: defaultOnTimeout === 'expire' ? 'expired' : 'rejected' } })
    expect(f.writes.filter(write => write.table === approvalReceipts)).toHaveLength(0)
  })
})
