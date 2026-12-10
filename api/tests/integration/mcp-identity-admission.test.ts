import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { endUsers, mcpConnectorProfiles, mcpOAuthAuthorizationCodes, mcpOAuthClients, mcpServers, members, organizations, sessions, workspaces } from '@weavz/core/db'
import type { Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { ensureAuthenticatedWorkspaceEndUser } from '../../src/lib/end-users/authenticated'
import { ensureMcpConnectorProfileForWorkspace } from '../../src/lib/mcp/connector-profile'
import { createMockRuntime, createTestApp } from '../helpers'

vi.mock('../../src/lib/billing/limit-warnings', () => ({ enqueueBillingQuotaResultWarning: vi.fn(), enqueueBillingLimitWarning: vi.fn() }))
const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace = `mcp_admission_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) { url.searchParams.set('options', `-c search_path=${namespace}`); url.searchParams.set('application_name', namespace) }
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const serverId = '33333333-3333-4333-8333-333333333333'
const userA = 'random-auth-admission-a', userB = 'random-auth-admission-b'
const publicUrl = 'https://platform.example.com'
const redirectUri = 'https://client.example.com/callback'
const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' ? `${type === 'uuid' ? ' default gen_random_uuid()' : ''} primary key`
      : ['created_at', 'updated_at', 'last_used_at'].includes(column.name) ? ' default now()' : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}
async function runtime() {
  const value = createMockRuntime(); value.db = db!
  Object.assign(value.config, { stripeSecretKey: 'local-fixture', publicUrl, betterAuthSecret: 'synthetic-consent-secret-for-local-fixture' })
  await value.cache.set(`plan:${orgId}`, 'free', 300)
  return value
}
async function seedCapacity(amount: number) {
  if (amount) await db!.insert(endUsers).values(Array.from({ length: amount }, (_, i) => ({ orgId, workspaceId, externalId: `existing-${i}` })))
}
async function count() { return (await db!.select({ total: sql<number>`count(*)::int` }).from(endUsers).where(eq(endUsers.orgId, orgId)))[0].total }
async function connector(value: Awaited<ReturnType<typeof runtime>>, authUserId = userA, provider: 'claude' | 'chatgpt' = 'claude') {
  return ensureMcpConnectorProfileForWorkspace(value, { provider, authUserId, workspaceId, userEmail: `${authUserId}@example.test` })
}
function authSession(authUserId = userA, emailVerified = true): Auth {
  return { api: { getSession: async () => ({ session: { id: `session-${authUserId}` }, user: { id: authUserId, email: `${authUserId}@example.test`, emailVerified, name: 'Synthetic user' } }) } } as unknown as Auth
}
async function authorize(value: Awaited<ReturnType<typeof runtime>>, authUserId = userA, emailVerified = true, connectorResource = false) {
  const auth = authSession(authUserId, emailVerified)
  const app = createTestApp(value, { auth })
  const query = new URLSearchParams({ response_type: 'code', client_id: 'admission-client', redirect_uri: redirectUri, code_challenge: 'fixture-challenge', code_challenge_method: 'S256', resource: connectorResource ? `${publicUrl}/mcp/weavz` : `${publicUrl}/mcp/srv_${serverId}`, scope: 'mcp:tools', ...(connectorResource ? { workspace_id: workspaceId } : {}) })
  const consent = await app.request(`/oauth/authorize?${query}`)
  expect(consent.status).toBe(200)
  const html = await consent.text()
  const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1].replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  const consentToken = field('consent_token'), returnUrl = field('return_url')
  expect(Boolean(consentToken && returnUrl)).toBe(true)
  return app.request('/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ consent_token: consentToken!, return_url: returnUrl!, decision: 'approve' }) })
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index end_user_external_fixture on end_users(org_id,workspace_id,external_id)'))
  await db.execute(sql.raw('create unique index connector_profile_fixture on mcp_connector_profiles(provider,auth_user_id,resource,workspace_id)'))
})
beforeEach(async () => {
  if (!db) return
  await db.execute(sql.raw('drop function if exists admission_gate() cascade'))
  await db.execute(sql.raw(`truncate ${tables.map(table => `"${getTableName(table)}"`).join(',')}`))
  await db.insert(organizations).values({ id: orgId, name: 'Admission fixture', slug: 'admission-fixture' })
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Admission fixture', slug: 'admission-fixture' })
  await db.insert(members).values([userA, userB].map(userId => ({ id: crypto.randomUUID(), organizationId: orgId, userId, role: 'owner' })))
  await db.insert(sessions).values([userA, userB].map(userId => ({ id: `session-${userId}`, userId, activeOrganizationId: orgId, token: `synthetic-${userId}`, expiresAt: new Date(Date.now() + 120_000) })))
  await db.insert(mcpServers).values({ id: serverId, orgId, workspaceId, name: 'Admission fixture', mode: 'TOOLS', authMode: 'oauth', endUserAccess: 'restricted', settings: {} })
  await db.insert(mcpOAuthClients).values({ clientId: 'admission-client', clientName: 'Admission fixture', redirectUris: [redirectUri], grantTypes: ['authorization_code'], responseTypes: ['code'], scopes: ['mcp:tools'], tokenEndpointAuthMethod: 'none' })
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
})

describe.skipIf(!db)('MCP identity admission with real PostgreSQL and OAuth HTTP', () => {
  it('rejects connector identity creation at the actual Free end-user cap before creating a server/profile', async () => {
    await seedCapacity(1000)
    await expect(connector(await runtime())).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED', details: { metric: 'endUsers' } })
    expect(await count()).toBe(1000)
    expect(await db!.select().from(mcpConnectorProfiles)).toHaveLength(0)
    expect(await db!.select().from(mcpServers)).toHaveLength(1)
  })
  it.each(['dashboard_self', 'mcp_connector'])('does not treat %s identities as owner-preadded on a restricted server', async source => {
    const value = await runtime()
    if (source === 'dashboard_self') await ensureAuthenticatedWorkspaceEndUser(value, { orgId, workspaceId, authUserId: userA })
    else await db!.insert(endUsers).values({ orgId, workspaceId, externalId: 'connector-fixture', authUserId: userA, metadata: { source } })
    expect((await authorize(value)).status).toBe(403)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes)).toHaveLength(0)
  })
  it('preserves exact owner-preadded identities on restricted servers', async () => {
    await db!.insert(endUsers).values({ orgId, workspaceId, externalId: 'customer-preadded', authUserId: userA, metadata: { source: 'api' } })
    expect((await authorize(await runtime())).status).toBe(302)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes)).toHaveLength(1)
  })
  it('does not let a workspace member manufacture an owner-preadded invitation through the dashboard API', async () => {
    await db!.update(members).set({ role: 'member' }).where(eq(members.userId, userA))
    const value = await runtime()
    const response = await createTestApp(value, { auth: authSession() }).request('/api/v1/end-users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ workspaceId, externalId: 'member-self-invitation', email: `${userA}@example.test` }) })
    const consent = await authorize(value)
    expect({ created: response.status, authorized: consent.status }).toEqual({ created: 403, authorized: 403 })
  })
  it('allows a verified explicit invitation despite a separate self-created personal identity', async () => {
    const value = await runtime()
    await ensureAuthenticatedWorkspaceEndUser(value, { orgId, workspaceId, authUserId: userA })
    const [invited] = await db!.insert(endUsers).values({ orgId, workspaceId, externalId: 'verified-invitation', email: `${userA}@example.test` }).returning()
    expect((await authorize(value)).status).toBe(302)
    expect((await db!.select().from(mcpOAuthAuthorizationCodes))[0].endUserId).toBe(invited.id)
    expect((await db!.select().from(endUsers).where(eq(endUsers.id, invited.id)))[0].authUserId).toBe(userA)
  })
  it('does not let self-created identities shadow an exact pre-added auth link', async () => {
    const value = await runtime()
    await ensureAuthenticatedWorkspaceEndUser(value, { orgId, workspaceId, authUserId: userA })
    const [invited] = await db!.insert(endUsers).values({ orgId, workspaceId, externalId: 'linked-invitation', authUserId: userA }).returning()
    expect((await authorize(value, userA, false)).status).toBe(302)
    expect((await db!.select().from(mcpOAuthAuthorizationCodes))[0].endUserId).toBe(invited.id)
  })
  it.each([false, true])('rejects unverified email claims and foreign-linked invitations (verified=%s)', async verified => {
    const [invited] = await db!.insert(endUsers).values({ orgId, workspaceId, externalId: 'unavailable-invitation', email: `${userA}@example.test`, authUserId: verified ? userB : null }).returning()
    expect((await authorize(await runtime(), userA, verified)).status).toBe(verified ? 409 : 403)
    expect((await db!.select().from(endUsers).where(eq(endUsers.id, invited.id)))[0].authUserId).toBe(verified ? userB : null)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes)).toHaveLength(0)
  })
  it('does not choose arbitrarily between ambiguous verified pre-added invitations', async () => {
    await db!.insert(endUsers).values(['first-invitation', 'second-invitation'].map(externalId => ({ orgId, workspaceId, externalId, email: `${userA}@example.test` })))
    expect((await authorize(await runtime())).status).toBe(409)
    expect((await db!.select().from(endUsers)).every(row => !row.authUserId)).toBe(true)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes)).toHaveLength(0)
  })
  it('does not adopt a self-provisioned row by email when an old auth link is absent, even on open servers', async () => {
    await db!.update(mcpServers).set({ endUserAccess: 'open' }).where(eq(mcpServers.id, serverId))
    const [old] = await db!.insert(endUsers).values({ orgId, workspaceId, externalId: `${userA}@example.test`, email: `${userA}@example.test`, metadata: { source: 'mcp_oauth_open' } }).returning()
    expect((await authorize(await runtime())).status).toBe(302)
    expect((await db!.select().from(endUsers).where(eq(endUsers.id, old.id)))[0].authUserId).toBeNull()
    expect((await db!.select().from(mcpOAuthAuthorizationCodes))[0].endUserId).not.toBe(old.id)
  })
  it('rejects open-joining new identities at the cap through the actual signed consent flow', async () => {
    await db!.update(mcpServers).set({ endUserAccess: 'open' }).where(eq(mcpServers.id, serverId))
    await seedCapacity(1000)
    const response = await authorize(await runtime())
    expect(response.status).toBe(403)
    expect(await response.text()).toContain('end-user allowance')
    expect(await count()).toBe(1000)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes)).toHaveLength(0)
  })
  it('shows a clear capacity error for the generic connector without creating a profile or server', async () => {
    await seedCapacity(1000)
    const response = await authorize(await runtime(), userA, true, true)
    expect(response.status).toBe(403)
    expect(await response.text()).toContain('end-user allowance')
    expect(await count()).toBe(1000)
    expect(await db!.select().from(mcpConnectorProfiles)).toHaveLength(0)
    expect(await db!.select().from(mcpServers)).toHaveLength(1)
  })
  it.each([['connector', false], ['connector', true], ['open', false], ['open', true]] as const)('serializes Personal and %s admission at their final shared slot (same identity=%s)', async (entry, same) => {
    await seedCapacity(999)
    const value = await runtime()
    if (entry === 'open') await db!.update(mcpServers).set({ endUserAccess: 'open' }).where(eq(mcpServers.id, serverId))
    const gateKey = Math.floor(Math.random() * 1_000_000_000) + 1_000_000_000
    await db!.execute(sql.raw(`create function admission_gate() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock(${gateKey}); return new; end $$`))
    await db!.execute(sql.raw('create trigger admission_gate before insert on end_users for each row execute function admission_gate()'))
    const gate = await admin!.$client.connect()
    let personal: ReturnType<typeof ensureAuthenticatedWorkspaceEndUser> | undefined
    let profile: Promise<any> | undefined
    let outcome: Promise<PromiseSettledResult<any>[]> | undefined
    try {
      await gate.query('begin'); await gate.query('select pg_advisory_xact_lock($1)', [gateKey])
      personal = ensureAuthenticatedWorkspaceEndUser(value, { orgId, workspaceId, authUserId: userA })
      const actor = same ? userA : userB
      profile = entry === 'connector' ? connector(value, actor) : authorize(value, actor).then(async response => {
        if (response.status === 403) return { quota: true }
        expect(response.status).toBe(302)
        const [endUser] = await db!.select().from(endUsers).where(and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, workspaceId), eq(endUsers.authUserId, actor))).limit(1)
        return { endUser }
      })
      outcome = Promise.allSettled([personal, profile])
      // Both requests must reach either the insertion gate or the shared org
      // lock before release. The old unlocked connector oversubscribes here.
      const deadline = Date.now() + 3000
      let waiting = 0
      while (Date.now() < deadline) {
        const result = await admin!.execute(sql`select count(*)::int as total from pg_stat_activity where application_name = ${namespace} and wait_event = 'advisory'`)
        waiting = (Array.isArray(result) ? result : result.rows)[0].total
        if (waiting >= 2) break
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(waiting).toBeGreaterThanOrEqual(2)
    } finally { await gate.query('rollback'); gate.release() }
    const results = await outcome!
    expect(await count()).toBe(1000)
    if (same) {
      expect(results.every(result => result.status === 'fulfilled')).toBe(true)
      const identity = (results[0] as PromiseFulfilledResult<any>).value.endUser
      expect((results[1] as PromiseFulfilledResult<any>).value.endUser.id).toBe(identity.id)
    } else {
      const admitted = results.filter(result => result.status === 'fulfilled' && 'endUser' in result.value)
      expect(admitted).toHaveLength(1)
    }
  }, 10_000)
  it('reuses the exact canonical Personal identity and its accurate provenance at capacity', async () => {
    const value = await runtime()
    const personal = await ensureAuthenticatedWorkspaceEndUser(value, { orgId, workspaceId, authUserId: userA })
    if (!('endUser' in personal)) throw new Error('Fixture identity was not created')
    await seedCapacity(999)
    const bundle = await connector(value)
    expect(bundle.endUser.id).toBe(personal.endUser.id)
    expect(bundle.endUser.metadata).toMatchObject({ source: 'dashboard_self' })
    expect((await connector(value)).profile.id).toBe(bundle.profile.id)
    expect(await count()).toBe(1000)
  })
  it('preserves unlimited self-hosted admission when billing is disabled', async () => {
    await seedCapacity(1000)
    const value = await runtime(); value.config.stripeSecretKey = undefined
    expect((await connector(value)).endUser.authUserId).toBe(userA)
    await db!.update(mcpServers).set({ endUserAccess: 'open' }).where(eq(mcpServers.id, serverId))
    expect((await authorize(value, userB)).status).toBe(302)
    expect(await count()).toBe(1002)
  })
})
