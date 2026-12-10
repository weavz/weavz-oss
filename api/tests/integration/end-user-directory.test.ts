import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { apiKeys, connections, endUsers, members, organizations, sessions, users, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createDb } from '../../../packages/core/src/db/client'
import endUserRoutes from '../../src/routes/end-users'
import type { AppBindings } from '../../src/routes/_helpers'
import { createMockRuntime } from '../helpers'

// Pool.end() may resolve before its clients emit end. Wait for actual socket
// closure before dropping the disposable database, including migration pools.
function databaseCloser(database: ReturnType<typeof createCfDb> | ReturnType<typeof createDb> | null) {
  const client = database?.$client
  if (!client || typeof client === 'function') return async () => { await client?.end() }
  const closing = new Set<Promise<void>>()
  client.on('connect', connection => {
    const closed = new Promise<void>(resolve => connection.once('end', resolve))
    closing.add(closed)
    void closed.then(() => closing.delete(closed))
  })
  return async () => { await client.end(); await Promise.all(closing) }
}

const source = process.env.WEAVZ_END_USER_DIRECTORY_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_mcp_fixture')) throw new Error('Requires disposable loopback weavz_mcp_fixture base database')
const name = `wvz_directory_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) { url.pathname = '/' + name; url.searchParams.delete('options') }
const db = url ? process.env.WEAVZ_END_USER_DIRECTORY_TEST_DRIVER === 'postgres-js' ? createDb(url.toString()) : createCfDb(url.toString()) : null
const closeDb = databaseCloser(db), closeAdmin = databaseCloser(admin)
let created = false
const orgId = '20000000-0000-4000-8000-000000000001', otherOrgId = '20000000-0000-4000-8000-000000000002'
const workspaceId = '10000000-0000-4000-8000-000000000001', siblingWorkspaceId = '10000000-0000-4000-8000-000000000002', foreignWorkspaceId = '10000000-0000-4000-8000-000000000003'
const userId = 'directory-owner-random-auth-text', otherUserId = 'directory-member-random-auth-text'
const id = (index: number) => `30000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`
const timestamp = new Date('2026-01-01T00:00:00Z')
beforeAll(async () => {
  if (!admin || !db) return
  await admin.execute(sql.raw(`create database "${name}"`)); created = true
  const migrationDb = createCfDb(url!.toString()), closeMigrationDb = databaseCloser(migrationDb)
  try { await migrate(migrationDb, { migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)) }) } finally { await closeMigrationDb() }
}, 60_000)
afterAll(async () => {
  try {
    await closeDb()
    if (admin && created) await admin.execute(sql.raw(`drop database if exists "${name}"`))
  } finally { await closeAdmin() }
})
beforeEach(async () => {
  if (!db) return
  await db.execute(sql`truncate organizations, users cascade`)
  await db.insert(users).values([{ id: userId, name: 'Owner', email: 'directory-owner@example.test' }, { id: otherUserId, name: 'Member', email: 'directory-member@example.test' }])
  await db.insert(organizations).values([{ id: orgId, name: 'Directory fixture', slug: 'directory-fixture' }, { id: otherOrgId, name: 'Foreign fixture', slug: 'foreign-directory-fixture' }])
  await db.insert(members).values({ id: 'directory-member', organizationId: orgId, userId, role: 'owner' })
  await db.insert(sessions).values({ id: 'directory-session', userId, token: 'synthetic-directory-cookie', activeOrganizationId: orgId, expiresAt: new Date(Date.now() + 3600_000) })
  await db.insert(workspaces).values([
    { id: workspaceId, orgId, name: 'Directory workspace', slug: 'directory' },
    { id: siblingWorkspaceId, orgId, name: 'Sibling workspace', slug: 'sibling' },
    { id: foreignWorkspaceId, orgId: otherOrgId, name: 'Foreign workspace', slug: 'foreign' },
  ])
  await db.insert(endUsers).values(Array.from({ length: 137 }, (_, index) => {
    const number = index + 1, label = String(number).padStart(4, '0')
    return { id: id(number), orgId, workspaceId, externalId: `Customer-${label}`, displayName: `Customer Name ${label}`, email: `customer${label}@example.test`, createdAt: timestamp, updatedAt: timestamp }
  }))
  await db.update(endUsers).set({ displayName: 'Target Beyond First Fifty', email: 'Find.Me+51@Example.Test' }).where(eq(endUsers.id, id(51)))
  for (const [number, externalId] of [[52, 'literal%needle'], [53, 'literal_needle'], [54, 'literal!needle'], [55, 'literal\\needle'], [56, 'literalXneedle']] as const) {
    await db.update(endUsers).set({ externalId }).where(eq(endUsers.id, id(number)))
  }
  await db.update(endUsers).set({ displayName: 'Rate 50%_!\\ team' }).where(eq(endUsers.id, id(57)))
  await db.update(endUsers).set({ displayName: 'Mixed Üser Team' }).where(eq(endUsers.id, id(58)))
  await db.update(endUsers).set({ displayName: null, email: null }).where(eq(endUsers.id, id(59)))
  await db.insert(endUsers).values([
    { id: id(201), orgId, workspaceId: siblingWorkspaceId, externalId: 'Customer-0051', displayName: 'Target Beyond First Fifty', email: 'Find.Me+51@Example.Test' },
    { id: id(202), orgId: otherOrgId, workspaceId: foreignWorkspaceId, externalId: 'Customer-0051', displayName: 'Target Beyond First Fifty', email: 'Find.Me+51@Example.Test' },
  ])
})
function fixture() {
  const runtime = createMockRuntime(); runtime.db = db!
  const auth = { api: { getSession: async ({ headers }: { headers: Headers }) => headers.get('Cookie') === 'directory=fixture' ? { session: { id: 'directory-session', activeOrganizationId: 'stale-cookie-project' }, user: { id: userId, name: 'Owner' } } : null } } as unknown as Auth
  const app = new Hono<AppBindings>()
  app.onError((error, c) => c.json({ error: error.message }, (error as any).status || 500))
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', auth); await next() })
  app.route('/', endUserRoutes)
  const request = (query: Record<string, string | number> = {}, headers: Record<string, string> = {}) => app.request(`/api/v1/end-users?${new URLSearchParams(Object.entries({ workspaceId, ...query }).map(([key, value]) => [key, String(value)]))}`, { headers: { Cookie: 'directory=fixture', ...headers } })
  return { request }
}
async function body(response: Response, status = 200): Promise<any> { expect(response.status, await response.clone().text()).toBe(status); return response.json() }
async function key(allowedIds: string[] | null) {
  const value = `wvz_directory_${crypto.randomUUID()}`
  await db!.insert(apiKeys).values({ orgId, name: 'Directory fixture key', keyHash: await hashApiKeyForStorage(value), keyPrefix: value.slice(0, 12), permissions: allowedIds ? { scope: 'workspace', workspaceIds: allowedIds } : null })
  return { Cookie: '', Authorization: `Bearer ${value}` }
}

describe.skipIf(!db)('End-user directory search through migrated PostgreSQL and HTTP', () => {
  it('preserves default pages and exposes users beyond the first fifty in stable order', async () => {
    const f = fixture()
    const first = await body(await f.request()), second = await body(await f.request({ offset: 50 })), third = await body(await f.request({ offset: 100 }))
    expect(first.endUsers).toHaveLength(50); expect(second.endUsers).toHaveLength(50); expect(third.endUsers).toHaveLength(37)
    expect([first.total, second.total, third.total]).toEqual([137, 137, 137])
    expect([...first.endUsers, ...second.endUsers, ...third.endUsers].map(row => row.id)).toEqual(Array.from({ length: 137 }, (_, index) => id(index + 1)))
    expect((await body(await f.request({ limit: 100 }))).endUsers).toHaveLength(100)
    expect((await body(await f.request({ limit: 1000 }))).endUsers).toHaveLength(100)
    expect(await body(await f.request({ offset: 1000 }))).toEqual({ endUsers: [], total: 137 })
  })
  it.each(['CUSTOMER-0051', 'bEyOnD fIrSt', 'find.me+51@EXAMPLE.test'])('searches external ID, display name or email beyond the first page: %s', async search => {
    const result = await body(await fixture().request({ search }))
    expect(result.total).toBe(1)
    expect(result.endUsers.map(row => row.id)).toEqual([id(51)])
    expect(await body(await fixture().request({ search, offset: 1 }))).toEqual({ endUsers: [], total: 1 })
  })
  it.each([
    ['literal%needle', [52]], ['literal_needle', [53]], ['literal!needle', [54]], ['literal\\needle', [55]],
    ['%', [52, 57]], ['_', [53, 57]], ['!', [54, 57]], ['\\', [55, 57]], ['%_!\\', [57]],
    ["' OR 1=1 --", []], ['missing-directory-user', []], [' ', [1, 2]],
  ] as const)('matches literal search characters without SQL wildcard expansion: %s', async (search, numbers) => {
    const result = await body(await fixture().request({ search, limit: search === ' ' ? 2 : 100 }))
    expect(result.endUsers.map(row => row.id)).toEqual(numbers.map(id))
    if (search !== ' ') expect(result.total).toBe(numbers.length)
  })
  it('paginates the filtered result with the same bounded total and nullable fields', async () => {
    const f = fixture(), all = await body(await f.request({ search: 'CUSTOMER-', limit: 100 })), rest = await body(await f.request({ search: 'customer-', limit: 100, offset: 100 }))
    expect(all.total).toBe(132); expect(rest.total).toBe(132)
    expect([...all.endUsers, ...rest.endUsers].map(row => row.id)).toEqual(Array.from({ length: 137 }, (_, i) => i + 1).filter(number => number < 52 || number > 56).map(id))
    expect((await body(await f.request({ search: '' }))).total).toBe(137)
    expect(await body(await f.request({ search: 'x'.repeat(200) }))).toEqual({ endUsers: [], total: 0 })
    expect(await body(await f.request({ search: 'mixed üSER' }))).toMatchObject({ total: 1, endUsers: [{ id: id(58) }] })
  })
  it('keeps search and totals inside organization, workspace and API-key scopes', async () => {
    const f = fixture(), allowed = await key([workspaceId]), sibling = await key([siblingWorkspaceId]), broad = await key(null)
    expect(await body(await f.request({ search: 'beyond first' }, allowed))).toMatchObject({ total: 1, endUsers: [{ id: id(51) }] })
    await body(await f.request({ workspaceId: siblingWorkspaceId, search: 'beyond first' }, allowed), 403)
    await body(await f.request({ search: 'beyond first' }, sibling), 403)
    await body(await f.request({ workspaceId: foreignWorkspaceId, search: 'beyond first' }, broad), 404)
    await body(await f.request({ workspaceId: foreignWorkspaceId, search: 'beyond first' }), 404)
    expect(await body(await f.request({ workspaceId: siblingWorkspaceId, search: 'beyond first' }))).toMatchObject({ total: 1, endUsers: [{ id: id(201) }] })
    await body(await f.request({ search: 'beyond first' }, { Cookie: '' }), 401)
    await db!.delete(members).where(eq(members.userId, userId))
    await body(await f.request({ search: 'beyond first' }), 403)
  })
  it('returns sanitized directory records and scoped counts without personal credentials or portal secrets', async () => {
    await db!.update(endUsers).set({ authUserId: userId, connectTokenHash: 'OWN-PORTAL-HASH-SYNTHETIC', connectTokenConfig: { integrationAlias: 'own-private-alias' }, connectTokenExpiresAt: new Date() }).where(eq(endUsers.id, id(1)))
    await db!.update(endUsers).set({ authUserId: otherUserId, connectTokenHash: 'OTHER-PORTAL-HASH-SYNTHETIC' }).where(eq(endUsers.id, id(2)))
    await db!.insert(connections).values([
      { orgId, workspaceId, endUserId: id(1), externalId: 'own-private-account', displayName: 'Own private account', integrationName: 'fixture-app', scope: 'USER', type: 'SECRET_TEXT', value: { secret_text: 'own-private-credential' } },
      { orgId, workspaceId, endUserId: id(2), externalId: 'other-private-account', displayName: 'Other private account', integrationName: 'fixture-app', scope: 'USER', type: 'SECRET_TEXT', value: { secret_text: 'other-private-credential' } },
      { orgId, workspaceId, endUserId: id(1), externalId: 'suspended-private-account', displayName: 'Suspended', integrationName: 'fixture-app', scope: 'USER', type: 'SECRET_TEXT', suspendedAt: new Date(), value: { secret_text: 'suspended-private-credential' } },
      { orgId, workspaceId: siblingWorkspaceId, endUserId: id(201), externalId: 'sibling-private-account', displayName: 'Sibling', integrationName: 'fixture-app', scope: 'USER', type: 'SECRET_TEXT', value: { secret_text: 'sibling-private-credential' } },
    ])
    const response = await fixture().request({ limit: 2, search: 'Customer-' }), text = await response.text(), result = JSON.parse(text)
    expect(result.endUsers.map(row => [row.id, row.type, row.connectionCount])).toEqual([[id(1), 'member', 1], [id(2), 'member', 1]])
    expect(text).not.toMatch(/PORTAL-HASH|private-credential|private-account|private-alias|connectToken|authUserId/)
    expect(text).not.toContain(userId); expect(text).not.toContain(otherUserId)
    expect(text).not.toContain(id(201))
  })
  it.each([{ search: 'x'.repeat(201) }, { limit: 0 }, { offset: -1 }, { offset: '1.5' }])('rejects invalid bounded queries without changing directory data: %j', async query => {
    const before = await db!.select().from(endUsers)
    await body(await fixture().request(query), 400)
    expect(await db!.select().from(endUsers)).toEqual(before)
  })
})
