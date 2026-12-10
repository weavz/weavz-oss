import { afterEach, describe, expect, it, vi } from 'vitest'
import { connections, connectSessions, endUsers, workspaces } from '@weavz/core/db'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const endUserId = '550e8400-e29b-41d4-a716-446655440002'
const headers = { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG, 'Content-Type': 'application/json' }

async function quotaRuntime(options: { existing?: boolean; current?: number; raceOnInsert?: boolean; raceAtQuota?: boolean } = {}) {
  const runtime = createMockRuntime()
  runtime.config.stripeSecretKey = 'sk_test_no_provider_calls'
  await runtime.cache.set(`plan:${VALID_ORG}`, 'free', 300)
  let exists = options.existing ?? false
  let identityLookupStarted = false
  const inserts: Array<{ table: unknown; values: Record<string, unknown> }> = []
  const endUser = { id: endUserId, orgId: VALID_ORG, workspaceId, externalId: 'customer-1', authUserId: null }
  const chain = (selection?: Record<string, unknown>, table?: unknown, inserting = false) => {
    let values: Record<string, unknown> = {}
    const result: Record<string, any> = {}
    result.from = (nextTable: unknown) => { table = nextTable; return result }
    for (const method of ['where', 'limit', 'offset', 'leftJoin', 'innerJoin', 'orderBy', 'set', 'onConflictDoNothing']) result[method] = () => result
    result.values = (nextValues: Record<string, unknown>) => { values = nextValues; inserts.push({ table, values }); return result }
    const rows = () => {
      if (inserting) {
        if (table === endUsers) {
          const conflict = exists || options.raceOnInsert
          exists = true
          return conflict ? [] : [endUser]
        }
        return [{ id: '550e8400-e29b-41d4-a716-446655440003', createdAt: new Date(), updatedAt: new Date(), ...values }]
      }
      if (selection?.count) {
        if (table === endUsers && options.raceAtQuota && identityLookupStarted) exists = true
        return [{ count: table === endUsers ? options.current ?? 1000 : 0 }]
      }
      if (table === workspaces) return [{ id: workspaceId }]
      if (table === endUsers) { identityLookupStarted = true; return exists ? [endUser] : [] }
      return []
    }
    result.returning = () => Promise.resolve(rows())
    result.then = (onResolve: any, onReject: any) => Promise.resolve(rows()).then(onResolve, onReject)
    return result
  }
  runtime.db = {
    select: (selection?: Record<string, unknown>) => chain(selection),
    insert: (table: unknown) => chain(undefined, table, true),
    execute: async () => [],
    transaction: async (callback: (tx: typeof runtime.db) => Promise<unknown>) => callback(runtime.db),
  } as any
  return { runtime, inserts }
}

afterEach(() => vi.restoreAllMocks())

describe.each(['/api/v1/connections', '/api/v1/connect/token'])('external end-user auto-provisioning through %s', path => {
  const body = path.endsWith('/token')
    ? { workspaceId, integrationName: 'openai', externalId: 'customer-openai', connectionName: 'Customer OpenAI', endUserId: 'customer-1' }
    : { workspaceId, integrationName: 'openai', externalId: 'customer-openai', displayName: 'Customer OpenAI', endUserId: 'customer-1', type: 'SECRET_TEXT', secretText: 'test-api-key' }

  it('reuses an existing user when the end-user allowance is full', async () => {
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider request'))
    const { runtime, inserts } = await quotaRuntime({ existing: true, current: 1000 })
    const response = await createTestApp(runtime).request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    expect(response.status).toBe(path.endsWith('/token') ? 200 : 201)
    expect(inserts.filter(row => row.table === endUsers)).toHaveLength(0)
    const created = inserts.find(row => row.table === (path.endsWith('/token') ? connectSessions : connections))
    expect(created?.values.endUserId).toBe(endUserId)
    expect(network).not.toHaveBeenCalled()
  })

  it('rejects a genuinely new user at the cap before creating credentials or a connect session', async () => {
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider request'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtime, inserts } = await quotaRuntime({ current: 1000 })
    const response = await createTestApp(runtime).request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'QUOTA_EXCEEDED', details: { current: 1000, limit: 1000, plan: 'free' } })
    expect(inserts).toEqual([])
    expect(network).not.toHaveBeenCalled()
  })

  it('recovers a conflicting insert by reusing the identity created concurrently', async () => {
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider request'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { runtime, inserts } = await quotaRuntime({ current: 999, raceOnInsert: true })
    const response = await createTestApp(runtime).request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    expect(response.status).toBe(path.endsWith('/token') ? 200 : 201)
    expect(inserts.filter(row => row.table === endUsers)).toHaveLength(1)
    const created = inserts.find(row => row.table === (path.endsWith('/token') ? connectSessions : connections))
    expect(created?.values.endUserId).toBe(endUserId)
    expect(network).not.toHaveBeenCalled()
  })

  it('reuses the same identity if it appears while the quota count reaches the cap', async () => {
    const { runtime, inserts } = await quotaRuntime({ current: 1000, raceAtQuota: true })
    const response = await createTestApp(runtime).request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    expect(response.status).toBe(path.endsWith('/token') ? 200 : 201)
    expect(inserts.filter(row => row.table === endUsers)).toHaveLength(0)
  })
})
