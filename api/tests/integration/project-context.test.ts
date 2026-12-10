import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createDb } from '../../../packages/core/src/db/client'
import { apiKeys, endUsers, mcpOAuthTokens, mcpServers, members, organizations, sessions, users, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { checkResourceQuota } from '@weavz/core/billing'
import { createMockRuntime } from '../helpers'
import projectRoutes from '../../src/routes/project-context'
import personalRoutes from '../../src/routes/personal'
import billingRoutes from '../../src/routes/billing'
import type { AppBindings } from '../../src/routes/_helpers'
import { ensureWorkspaceMcpServer } from '../../src/lib/mcp/workspace-server'
import { setupProjectContext } from '../../src/lib/workspaces/project-context'

vi.mock('@weavz/core/billing', async original => ({ ...await original<any>(), checkResourceQuota: vi.fn(async () => ({ allowed: true, current: 0, limit: 10, plan: 'team' })) }))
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

const source = process.env.WEAVZ_PROJECT_CONTEXT_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_mcp_fixture')) throw new Error('Requires disposable loopback weavz_mcp_fixture base database')
const name = `wvz_project_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) { url.pathname = '/' + name; url.searchParams.delete('options') }
const usePostgresJs = process.env.WEAVZ_PROJECT_CONTEXT_TEST_DRIVER === 'postgres-js'
const db = url ? usePostgresJs ? createDb(url.toString()) : createCfDb(url.toString()) : null
const closeDb = databaseCloser(db), closeAdmin = databaseCloser(admin)
let created = false
const orgId = '20000000-0000-4000-8000-000000000001', otherOrgId = '20000000-0000-4000-8000-000000000002', userId = 'project-owner-random-text'
const workspaceId = '10000000-0000-4000-8000-000000000001', secondWorkspaceId = '10000000-0000-4000-8000-000000000002', foreignWorkspaceId = '10000000-0000-4000-8000-000000000003'
const getPath = '/api/v1/organizations/project-context', postPath = '/api/v1/organizations/project-setup', personalPath = '/api/v1/personal/setup'
beforeAll(async () => {
  if (!admin || !db) return
  await admin.execute(sql.raw(`create database "${name}"`)); created = true
  // Migrations run through the node-postgres adapter; business queries are
  // exercised using either production-compatible driver.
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
  vi.mocked(checkResourceQuota).mockResolvedValue({ allowed: true, current: 0, limit: 10, plan: 'team' })
  if (!db) return
  await db.execute(sql`truncate organizations, users cascade`)
  await db.insert(users).values({ id: userId, name: 'Synthetic owner', email: 'project@example.test' })
  await db.insert(organizations).values([{ id: orgId, name: 'Synthetic project', slug: 'project-fixture' }, { id: otherOrgId, name: 'Other project', slug: 'other-project-fixture' }])
  await db.insert(members).values({ id: 'project-member', organizationId: orgId, userId, role: 'owner' })
  await db.insert(sessions).values({ id: 'project-session', userId, token: 'synthetic-project-cookie', activeOrganizationId: orgId, expiresAt: new Date(Date.now() + 3600_000) })
})
function fixture() {
  const runtime = createMockRuntime(); runtime.db = db!; runtime.config.dashboardUrl = 'https://dashboard.example.test'
  const auth = { api: { getSession: async ({ headers }: { headers: Headers }) => headers.get('Cookie') === 'project=fixture' ? { session: { id: 'project-session', activeOrganizationId: 'stale-cookie-org' }, user: { id: userId, name: 'Owner' } } : null } } as unknown as Auth
  const app = new Hono<AppBindings>()
  app.onError((error, c) => c.json({ error: error.message }, (error as any).status || 500))
  app.use('*', async (c, next) => { c.set('runtime', runtime); c.set('auth', auth); await next() })
  app.route('/', projectRoutes); app.route('/', personalRoutes); app.route('/', billingRoutes)
  const request = (path = getPath, body?: unknown, extra: Record<string, string> = {}, method?: string) => app.request(path, {
    method: method || (body === undefined ? 'GET' : 'POST'), headers: { Cookie: 'project=fixture', 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl!, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { request, runtime }
}
async function addWorkspace(id = workspaceId, ownerOrg = orgId) {
  const [workspace] = await db!.insert(workspaces).values({ id, orgId: ownerOrg, name: `Fixture ${id.slice(-1)}`, slug: `fixture-${id.slice(-1)}` }).returning()
  return workspace
}
async function setMetadata(metadata: unknown) { await db!.update(organizations).set({ metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata) }).where(eq(organizations.id, orgId)) }
async function snapshot() { return Promise.all([db!.select().from(organizations), db!.select().from(workspaces), db!.select().from(mcpServers), db!.select().from(mcpOAuthTokens)]) }
async function responseBody(response: Response, status = 200): Promise<any> { expect(response.status, await response.clone().text()).toBe(status); return response.json() }

describe.skipIf(!db)('Project context through real PostgreSQL and HTTP', () => {
  it('reads missing and sole contexts without provisioning or persisting anything', async () => {
    const f = fixture(), before = await snapshot()
    expect(await responseBody(await f.request())).toMatchObject({ orgId, status: 'needs_setup', workspace: null, candidates: [], canManage: true })
    expect(await snapshot()).toEqual(before)
    await addWorkspace(); const sole = await snapshot()
    expect(await responseBody(await f.request())).toMatchObject({ orgId, status: 'ready', workspace: { id: workspaceId, mcpServer: null }, candidates: [{ id: workspaceId }] })
    expect(await snapshot()).toEqual(sole)
  })
  it('serializes project and personal retries into one workspace and canonical endpoint', async () => {
    const f = fixture()
    const responses = await Promise.all(Array.from({ length: 8 }, (_, i) => f.request(i % 2 ? postPath : personalPath, {})))
    const bodies = await Promise.all(responses.map(response => responseBody(response)))
    expect(new Set(bodies.map(body => body.workspaceId)).size).toBe(1)
    expect(await db!.select().from(workspaces)).toHaveLength(1)
    const [server] = await db!.select().from(mcpServers)
    expect(server).toMatchObject({ isCanonical: true, mode: 'TOOLS', authMode: 'oauth', endUserAccess: 'restricted', allowWorkspaceMembers: true })
    expect(await responseBody(await f.request())).toMatchObject({ status: 'ready', workspace: { id: server.workspaceId, mcpServer: { id: server.id, mcpEndpoint: `http://localhost:3000/mcp/srv_${server.id}` } } })
  })
  it('creates a Production setup through project bootstrap and reuses it on retries', async () => {
    const f = fixture(), first = await responseBody(await f.request(postPath, {}))
    expect(first).toMatchObject({ status: 'ready', workspace: { name: 'Production' } })
    const before = await snapshot()
    expect(await responseBody(await f.request(postPath, {}))).toEqual(first)
    expect(await snapshot()).toEqual(before)
  })
  it('creates one personal project/default for concurrent users’ first-use retries', async () => {
    await db!.execute(sql`truncate organizations cascade`)
    await db!.update(sessions).set({ activeOrganizationId: null })
    const f = fixture()
    const bodies = await Promise.all((await Promise.all(Array.from({ length: 3 }, () => f.request(personalPath, {})))).map(response => responseBody(response)))
    expect(new Set(bodies.map(body => body.orgId)).size).toBe(1)
    expect(new Set(bodies.map(body => body.workspaceId)).size).toBe(1)
    const [org] = await db!.select().from(organizations)
    expect(JSON.parse(org.metadata!)).toEqual({ weavzDashboard: { defaultWorkspaceId: bodies[0].workspaceId } })
    expect(await db!.select().from(workspaces)).toHaveLength(1)
    expect(await db!.select().from(mcpServers)).toHaveLength(1)
  })
  it('requires an explicit manager selection for ambiguous legacy projects and preserves endpoint grants/settings', async () => {
    await addWorkspace(); await addWorkspace(secondWorkspaceId)
    const server = await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId: secondWorkspaceId, createdBy: userId }))
    await db!.update(mcpServers).set({ mode: 'TOOLS', authMode: 'bearer', allowWorkspaceMembers: false, settings: { mcpApp: { enabled: false } } }).where(eq(mcpServers.id, server.id))
    const [identity] = await db!.insert(endUsers).values({ orgId, workspaceId: secondWorkspaceId, externalId: 'retained-customer' }).returning()
    await db!.insert(mcpOAuthTokens).values({ orgId, workspaceId: secondWorkspaceId, mcpServerId: server.id, endUserId: identity.id, tokenHash: 'synthetic-retained-grant', tokenPrefix: 'mcp_fixture', expiresAt: new Date(Date.now() + 3600_000) })
    const metadata = { spendCapCents: 1000, custom: { retained: true }, weavzDashboard: { theme: 'paper' } }
    await setMetadata(metadata)
    const before = await snapshot(), f = fixture()
    expect(await responseBody(await f.request())).toMatchObject({ status: 'selection_required', workspace: null })
    for (const path of [postPath, personalPath]) expect(await responseBody(await f.request(path, {}), 409)).toMatchObject({ code: 'PROJECT_SETUP_REQUIRED' })
    expect(await snapshot()).toEqual(before)
    expect(await responseBody(await f.request(postPath, { workspaceId: secondWorkspaceId }))).toMatchObject({ status: 'ready', workspaceId: secondWorkspaceId, workspace: { id: secondWorkspaceId, mcpServer: { id: server.id, mode: 'TOOLS', authMode: 'bearer', allowWorkspaceMembers: false } } })
    const after = await snapshot(); expect(after.slice(1)).toEqual(before.slice(1))
    expect(JSON.parse(after[0].find(row => row.id === orgId)!.metadata!)).toEqual({ ...metadata, weavzDashboard: { ...metadata.weavzDashboard, defaultWorkspaceId: secondWorkspaceId } })
    expect(await responseBody(await f.request(personalPath, {}))).toEqual({ orgId, workspaceId: secondWorkspaceId })
    expect(await responseBody(await f.request(postPath, { workspaceId }), 409)).toMatchObject({ code: 'PROJECT_DEFAULT_ALREADY_CONFIGURED' })
  })
  it.each(['suspended', 'suspendedAt', 'missing', 'foreign', 'malformed'])('does not fall back from a %s default; permits explicit manager recovery', async kind => {
    await addWorkspace(); await addWorkspace(secondWorkspaceId); await addWorkspace(foreignWorkspaceId, otherOrgId)
    if (kind === 'suspended') await db!.update(workspaces).set({ suspended: true }).where(eq(workspaces.id, workspaceId))
    if (kind === 'suspendedAt') await db!.update(workspaces).set({ suspendedAt: new Date() }).where(eq(workspaces.id, workspaceId))
    const selected = kind === 'foreign' ? foreignWorkspaceId : kind === 'missing' ? '10000000-0000-4000-8000-000000000099' : kind === 'malformed' ? false : workspaceId
    await setMetadata({ weavzDashboard: { defaultWorkspaceId: selected } })
    const before = await snapshot(), f = fixture()
    expect(await responseBody(await f.request())).toMatchObject({ status: 'default_unavailable', workspace: null })
    for (const path of [postPath, personalPath]) await responseBody(await f.request(path, {}), 409)
    expect(await snapshot()).toEqual(before)
    await responseBody(await f.request(postPath, { workspaceId: foreignWorkspaceId }), 404)
    expect(await snapshot()).toEqual(before)
    expect(await responseBody(await f.request(postPath, { workspaceId: secondWorkspaceId }))).toMatchObject({ status: 'ready', workspaceId: secondWorkspaceId })
    const after = await snapshot()
    expect(after[1]).toEqual(before[1])
    expect(after[3]).toEqual(before[3])
    expect(JSON.parse(after[0].find(row => row.id === orgId)!.metadata!)).toEqual({ weavzDashboard: { defaultWorkspaceId: secondWorkspaceId } })
  })
  it.each(['opaque', '[]', 'null', '{"weavzDashboard":false}'])('refuses unsupported metadata %s without overwriting it', async metadata => {
    await addWorkspace(); await setMetadata(metadata)
    const before = await snapshot(), f = fixture()
    expect(await responseBody(await f.request())).toMatchObject({ status: 'default_unavailable', workspace: null })
    expect(await responseBody(await f.request(postPath, {}), 409)).toMatchObject({ code: 'PROJECT_METADATA_UNSUPPORTED' })
    expect(await snapshot()).toEqual(before)
  })
  it('rejects cross-project selection, CSRF, forged fields, API and service credentials', async () => {
    await addWorkspace(); await addWorkspace(secondWorkspaceId); await addWorkspace(foreignWorkspaceId, otherOrgId)
    const f = fixture(), before = await snapshot()
    await responseBody(await f.request(postPath, { workspaceId: foreignWorkspaceId }), 404)
    await responseBody(await f.request(postPath, {}, { Origin: 'https://attacker.example.test' }), 403)
    await responseBody(await f.request(postPath, { orgId: otherOrgId }), 400)
    await responseBody(await f.request(getPath, undefined, { Cookie: '', 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId }), 403)
    const key = 'wvz_synthetic_project_test'
    await db!.insert(apiKeys).values({ orgId, name: 'Synthetic key', keyHash: await hashApiKeyForStorage(key), keyPrefix: 'wvz_synthetic' })
    await responseBody(await f.request(getPath, undefined, { Cookie: '', Authorization: `Bearer ${key}` }), 403)
    expect(await snapshot()).toEqual(before)
  })
  it('retains ordinary members’ sole personal setup without allowing project-wide selection/persistence', async () => {
    await addWorkspace(); await db!.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId }))
    await db!.update(members).set({ role: 'member' }).where(eq(members.userId, userId))
    const f = fixture(), before = await snapshot()
    expect(await responseBody(await f.request())).toMatchObject({ canManage: false, status: 'ready' })
    await responseBody(await f.request(postPath, {}), 403)
    expect(await responseBody(await f.request(personalPath, {}))).toEqual({ orgId, workspaceId })
    expect(await snapshot()).toEqual(before)
  })
  it.each(['missing', 'noncanonical'])('ordinary members cannot provision or adopt a %s shared endpoint', async state => {
    await addWorkspace()
    if (state === 'noncanonical') await db!.insert(mcpServers).values({
      orgId, workspaceId, name: 'Existing restricted endpoint', createdBy: userId,
      mode: 'TOOLS', authMode: 'bearer', endUserAccess: 'restricted',
      isCanonical: false, allowWorkspaceMembers: false, settings: { mcpApp: { enabled: false } },
    })
    await db!.update(members).set({ role: 'member' }).where(eq(members.userId, userId))
    const before = await snapshot()
    expect(await responseBody(await fixture().request(personalPath, {}), 403)).toMatchObject({ code: 'ORG_MANAGER_REQUIRED' })
    expect(await snapshot()).toEqual(before)
  })
  it('preserves concurrent billing metadata and project defaults after waiting on the same organization row', async () => {
    const metadata = { custom: { retained: true }, weavzDashboard: { theme: 'paper' } }
    await setMetadata(metadata)
    const f = fixture()
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const acquired = new Promise<void>(resolve => { entered = resolve })
    const setup = db!.transaction(async tx => {
      const context = await setupProjectContext(tx, f.runtime, { orgId, userId, sessionId: 'project-session' })
      entered(); await gate
      return context
    })
    await acquired
    const billing = f.request('/api/v1/billing/spend-cap', { maxCents: 4321 }, {}, 'PATCH')
    try {
      let waiting = false
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const value = await db!.execute(sql`select exists(select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting`)
        const rows = Array.isArray(value) ? value : value.rows
        waiting = rows[0].waiting as boolean
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 10))
      }
      expect(waiting).toBe(true)
    } finally { release() }
    const context = await setup
    expect(await responseBody(await billing)).toEqual({ success: true, spendCapCents: 4321 })
    const [org] = await db!.select().from(organizations).where(eq(organizations.id, orgId))
    expect(JSON.parse(org.metadata!)).toEqual({ ...metadata, spendCapCents: 4321, weavzDashboard: { ...metadata.weavzDashboard, defaultWorkspaceId: context.workspaceId } })
    expect(await responseBody(await f.request('/api/v1/billing/spend-cap', { maxCents: null }, {}, 'PATCH'))).toEqual({ success: true, spendCapCents: null })
    const [uncapped] = await db!.select().from(organizations).where(eq(organizations.id, orgId))
    expect(JSON.parse(uncapped.metadata!)).toEqual({ ...metadata, weavzDashboard: { ...metadata.weavzDashboard, defaultWorkspaceId: context.workspaceId } })
  })
  it.each(['removedMembership', 'activeProject'])('revalidates billing %s after waiting for the metadata row lock', async change => {
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const acquired = new Promise<void>(resolve => { entered = resolve })
    const blocker = db!.transaction(async tx => {
      await tx.select().from(organizations).where(eq(organizations.id, orgId)).for('update')
      entered(); await gate
    })
    await acquired
    const before = await snapshot(), pending = fixture().request('/api/v1/billing/spend-cap', { maxCents: 4321 }, {}, 'PATCH')
    try {
      let waiting = false
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const value = await db!.execute(sql`select exists(select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting`)
        const rows = Array.isArray(value) ? value : value.rows
        waiting = rows[0].waiting as boolean
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 10))
      }
      expect(waiting).toBe(true)
      if (change === 'removedMembership') await db!.delete(members).where(eq(members.userId, userId))
      else await db!.update(sessions).set({ activeOrganizationId: otherOrgId })
    } finally { release(); await blocker }
    expect(await responseBody(await pending, 403)).toMatchObject({ code: 'PROJECT_SESSION_CHANGED' })
    expect(await snapshot()).toEqual(before)
  })
  it.each(['opaque', '[]', 'null'])('billing preserves unsupported metadata rather than resetting it: %s', async metadata => {
    await setMetadata(metadata)
    const before = await snapshot()
    expect(await responseBody(await fixture().request('/api/v1/billing/spend-cap', { maxCents: 4321 }, {}, 'PATCH'), 409)).toMatchObject({ code: 'ORGANIZATION_METADATA_UNSUPPORTED' })
    expect(await snapshot()).toEqual(before)
  })
  it('checks quota before creating or persisting a default', async () => {
    vi.mocked(checkResourceQuota).mockResolvedValue({ allowed: false, current: 1, limit: 1, plan: 'free' })
    const f = fixture(), before = await snapshot()
    for (const path of [postPath, personalPath]) expect(await responseBody(await f.request(path, {}), 403)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
    expect(await snapshot()).toEqual(before)
  })
  it.each(['role', 'activeProject'])('revalidates %s after waiting for the project setup lock', async change => {
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const acquired = new Promise<void>(resolve => { entered = resolve })
    const blocker = db!.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-workspace:${orgId}`}, 0))`)
      entered(); await gate
    })
    await acquired
    const before = await snapshot(), pending = fixture().request(postPath, {})
    try {
      let waiting = false
      for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
        const value = await db!.execute(sql`select exists(select 1 from pg_stat_activity where datname = current_database() and wait_event = 'advisory') as waiting`)
        const rows = Array.isArray(value) ? value : value.rows
        waiting = rows[0].waiting as boolean
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 10))
      }
      expect(waiting).toBe(true)
      if (change === 'role') await db!.update(members).set({ role: 'member' }).where(eq(members.userId, userId))
      else await db!.update(sessions).set({ activeOrganizationId: otherOrgId })
    } finally { release(); await blocker }
    expect(await responseBody(await pending, 403)).toMatchObject({ code: change === 'role' ? 'ORG_MANAGER_REQUIRED' : 'PROJECT_SESSION_CHANGED' })
    expect(await snapshot()).toEqual(before)
  })
  it('rejects removed/expired sessions and derives the organization from the DB', async () => {
    const f = fixture()
    await db!.update(sessions).set({ expiresAt: new Date(0) }); await responseBody(await f.request(), 401)
    await db!.update(sessions).set({ expiresAt: new Date(Date.now() + 3600_000) })
    await db!.delete(members); await responseBody(await f.request(), 403)
    await db!.insert(members).values({ id: 'other-membership', organizationId: otherOrgId, userId, role: 'admin' })
    await db!.update(sessions).set({ activeOrganizationId: otherOrgId })
    expect(await responseBody(await f.request())).toMatchObject({ orgId: otherOrgId, status: 'needs_setup' })
  })
  it('rolls back new personal project and membership if endpoint creation fails', async () => {
    await db!.execute(sql`truncate organizations cascade`)
    await db!.update(sessions).set({ activeOrganizationId: null })
    await db!.execute(sql.raw("create function fail_project_endpoint() returns trigger language plpgsql as $$ begin raise exception 'fixture endpoint failure'; end $$"))
    await db!.execute(sql.raw('create trigger fail_project_endpoint before insert on mcp_servers for each row execute function fail_project_endpoint()'))
    try {
      await responseBody(await fixture().request(personalPath, {}), 500)
      expect(await db!.select().from(organizations)).toHaveLength(0)
      expect(await db!.select().from(members)).toHaveLength(0)
      expect(await db!.select().from(workspaces)).toHaveLength(0)
      expect((await db!.select().from(sessions))[0].activeOrganizationId).toBeNull()
    } finally { await db!.execute(sql.raw('drop trigger fail_project_endpoint on mcp_servers')); await db!.execute(sql.raw('drop function fail_project_endpoint()')) }
  })
})
