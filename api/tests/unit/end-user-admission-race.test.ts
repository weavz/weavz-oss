import { afterEach, describe, expect, it, vi } from 'vitest'
import { endUsers, workspaces, type Database } from '@weavz/core/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { ensureExternalEndUser, withEndUserAdmission } from '../../src/lib/end-users/ensure-external'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const secondWorkspaceId = '550e8400-e29b-41d4-a716-446655440002'
const headers = { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG, 'Content-Type': 'application/json' }
const dialect = new PgDialect()

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

// Transactions deliberately do not serialize callbacks. Only executing the
// advisory lock holds the per-org mutex until commit/rollback. Removing that
// SQL lets both requests observe 999 users and this regression admits two.
async function admissionRuntime(options: { concurrent?: number; existing?: string; initialCount?: number; nodePg?: boolean } = {}) {
  const runtime = createMockRuntime()
  runtime.config.stripeSecretKey = 'sk_test_no_provider_calls'
  await runtime.cache.set(`plan:${VALID_ORG}`, 'free', 300)
  const users = new Map<string, typeof endUsers.$inferSelect>()
  const makeUser = (values: Record<string, any>) => ({
    id: `550e8400-e29b-41d4-a716-${String(users.size + 10).padStart(12, '0')}`,
    authUserId: null, displayName: null, email: null, metadata: null,
    connectTokenHash: null, connectTokenExpiresAt: null, connectTokenConfig: null,
    createdAt: new Date(), updatedAt: new Date(), ...values,
  } as typeof endUsers.$inferSelect)
  if (options.existing) users.set(`${workspaceId}:${options.existing}`, makeUser({ orgId: VALID_ORG, workspaceId, externalId: options.existing }))
  const initialSize = users.size
  const count = () => (options.initialCount ?? 999) + users.size - initialSize
  const locks: Array<{ sql: string; params: unknown[] }> = []
  const tails = new Map<string, Promise<void>>()
  const transactionGate = deferred()
  let transactionEntries = 0
  let releases = 0

  const chain = (selection?: Record<string, unknown>, table?: unknown, inserting = false) => {
    let params: unknown[] = []
    let values: Record<string, any> = {}
    const builder: Record<string, any> = {}
    builder.from = (next: unknown) => { table = next; return builder }
    builder.where = (condition: SQL) => { params = dialect.sqlToQuery(condition).params; return builder }
    for (const method of ['limit', 'offset', 'orderBy', 'leftJoin', 'innerJoin', 'onConflictDoNothing']) builder[method] = () => builder
    builder.values = (next: Record<string, any>) => { values = next; return builder }
    const rows = () => {
      if (inserting) {
        if (table !== endUsers) return [{ id: 'activity-or-session', ...values, createdAt: new Date(), updatedAt: new Date() }]
        const key = `${values.workspaceId}:${values.externalId}`
        if (users.has(key)) return []
        const user = makeUser(values)
        users.set(key, user)
        return [user]
      }
      if (selection?.count) return [{ count: table === endUsers ? count() : 0 }]
      if (table === workspaces) return [{ id: params[0] }]
      if (table === endUsers) return [users.get(`${params[1]}:${params[2]}`)].filter(Boolean)
      return []
    }
    builder.returning = () => Promise.resolve().then(rows)
    builder.then = (resolve: any, reject: any) => Promise.resolve().then(rows).then(resolve, reject)
    return builder
  }

  const db = {
    select: (selection?: Record<string, unknown>) => chain(selection),
    insert: (table: unknown) => chain(undefined, table, true),
    transaction: async (callback: (tx: Database) => Promise<unknown>, config: unknown) => {
      expect(config).toEqual({ isolationLevel: 'read committed' })
      transactionEntries++
      if (transactionEntries === (options.concurrent ?? 2)) transactionGate.resolve()
      await transactionGate.promise
      let release: (() => void) | undefined
      const tx = {
        select: db.select,
        insert: db.insert,
        execute: async (query: SQL) => {
          const statement = dialect.sqlToQuery(query)
          locks.push(statement)
          expect(statement.sql).toContain('pg_advisory_xact_lock(hashtextextended(')
          const key = String(statement.params[0])
          const previous = tails.get(key) ?? Promise.resolve()
          const unlocked = deferred()
          tails.set(key, previous.then(() => unlocked.promise))
          await previous
          release = unlocked.resolve
          return options.nodePg ? { rows: [], rowCount: 0 } : []
        },
      }
      try { return await callback(tx as unknown as Database) }
      finally { if (release) { release(); releases++ } }
    },
  }
  runtime.db = db as unknown as Database
  return { runtime, users, locks, count, released: () => releases }
}

afterEach(() => vi.restoreAllMocks())

describe.each([false, true])('atomic external end-user admission (node-postgres result=%s)', nodePg => {
  it('admits only one distinct identity into the final slot across workspaces', async () => {
    const fixture = await admissionRuntime({ nodePg })
    const results = await Promise.all([
      ensureExternalEndUser(fixture.runtime, { orgId: VALID_ORG, workspaceId, externalId: 'customer-a' }),
      ensureExternalEndUser(fixture.runtime, { orgId: VALID_ORG, workspaceId: secondWorkspaceId, externalId: 'customer-b' }),
    ])
    expect(results.filter(result => 'endUser' in result)).toHaveLength(1)
    expect(results.find(result => 'quota' in result)).toMatchObject({ quota: { allowed: false, current: 1000, limit: 1000 } })
    expect(fixture.count()).toBe(1000)
    expect(fixture.locks.map(lock => lock.params)).toEqual([[`end-user-admission:${VALID_ORG}`], [`end-user-admission:${VALID_ORG}`]])
    expect(fixture.released()).toBe(2)
  })

  it('reuses one identity created concurrently without consuming a second slot', async () => {
    const fixture = await admissionRuntime({ nodePg })
    const identity = { orgId: VALID_ORG, workspaceId, externalId: 'same-customer' }
    const results = await Promise.all([ensureExternalEndUser(fixture.runtime, identity), ensureExternalEndUser(fixture.runtime, identity)])
    expect(results.every(result => 'endUser' in result)).toBe(true)
    expect(results[0]).toEqual(results[1])
    expect(fixture.users.size).toBe(1)
    expect(fixture.count()).toBe(1000)
    expect(fixture.released()).toBe(2)
  })
})

it.each(['/api/v1/connect/token', '/api/v1/connections'])('shares the final slot between explicit creation and %s', async path => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider request'))
  const fixture = await admissionRuntime()
  const app = createTestApp(fixture.runtime)
  const autoBody = path.endsWith('/token')
    ? { workspaceId, integrationName: 'openai', externalId: 'customer-openai', connectionName: 'Customer OpenAI', endUserId: 'auto-customer' }
    : { workspaceId, integrationName: 'openai', externalId: 'customer-openai', displayName: 'Customer OpenAI', endUserId: 'auto-customer', type: 'SECRET_TEXT', secretText: 'test-api-key' }
  const responses = await Promise.all([
    app.request('/api/v1/end-users', { method: 'POST', headers, body: JSON.stringify({ workspaceId, externalId: 'direct-customer' }) }),
    app.request(path, { method: 'POST', headers, body: JSON.stringify(autoBody) }),
  ])
  expect(responses.filter(response => response.ok)).toHaveLength(1)
  const denied = responses.find(response => !response.ok)!
  expect(denied.status).toBe(403)
  expect(await denied.json()).toMatchObject({ code: 'QUOTA_EXCEEDED', details: { current: 1000, limit: 1000 } })
  expect(fixture.count()).toBe(1000)
  expect(fixture.locks).toHaveLength(2)
  expect(network).not.toHaveBeenCalled()
})

it('retains explicit duplicate 409 at the cap without an additional insert', async () => {
  const fixture = await admissionRuntime({ concurrent: 1, existing: 'existing-customer', initialCount: 1000 })
  const response = await createTestApp(fixture.runtime).request('/api/v1/end-users', {
    method: 'POST', headers, body: JSON.stringify({ workspaceId, externalId: 'existing-customer' }),
  })
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ code: 'DUPLICATE' })
  expect(fixture.users.size).toBe(1)
})

it('returns one created response and one duplicate for concurrent explicit creates of the same identity', async () => {
  const fixture = await admissionRuntime()
  const app = createTestApp(fixture.runtime)
  const request = () => app.request('/api/v1/end-users', {
    method: 'POST', headers, body: JSON.stringify({ workspaceId, externalId: 'same-customer' }),
  })
  const responses = await Promise.all([request(), request()])
  expect(responses.map(response => response.status).sort()).toEqual([201, 409])
  expect(fixture.users.size).toBe(1)
  expect(fixture.count()).toBe(1000)
})

it('releases admission after rollback so a later request can proceed', async () => {
  const fixture = await admissionRuntime({ concurrent: 1 })
  await expect(withEndUserAdmission(fixture.runtime.db, VALID_ORG, async () => { throw new Error('abort') })).rejects.toThrow('abort')
  const result = await ensureExternalEndUser(fixture.runtime, { orgId: VALID_ORG, workspaceId, externalId: 'after-rollback' })
  expect(result).toHaveProperty('endUser.externalId', 'after-rollback')
  expect(fixture.released()).toBe(2)
})
