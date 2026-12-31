import { buildApprovalReceiptInsert } from '@weavz/core/approvals'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDb, type Database } from '../../../packages/core/src/db/client'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { apiKeys, approvalPolicies, approvalRequests, approvalReceipts, endUsers, members, mcpOAuthClients, mcpOAuthAuthorizationCodes, mcpOAuthTokens, mcpServers, mcpServerTools, organizations, sessions, users, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createMockRuntime, createTestApp } from '../helpers'
import { ensureWorkspaceMcpServer } from '../../src/lib/mcp/workspace-server'
import { syncAllWorkspaceIntegrationsToServer } from '../../src/lib/workspace-sync'
import { generateMcpOAuthAccessToken, hashToken, hashMcpOAuthAuthorizationCode, validateMcpAuthByBearer } from '../../src/lib/mcp/protocol'
import { OPENAI_PUBLIC_PROFILE, OPENAI_PUBLIC_ACCESS_ISSUER, OPENAI_PUBLIC_REFRESH_ISSUER, publicToolName } from '../../src/lib/mcp/public-profile'
import { PUBLIC_APP_URI } from '../../src/lib/mcp/public-app'

const source = process.env.WEAVZ_MCP_WORKSPACES_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_mcp_fixture')) throw new Error('Disposable local weavz_mcp_fixture required')
const namespace = `public_mcp_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.pathname = '/' + namespace
const migrationDb = url ? createCfDb(url.toString()) : null
const nodeDb = url && process.env.WEAVZ_PUBLIC_CONNECTOR_TEST_DRIVER === 'postgres-js' ? createDb(url.toString()) : null
const db: Database | null = nodeDb || migrationDb
const runtime = createMockRuntime()
if (db) runtime.db = db
const orgId = '11111111-1111-4111-8111-111111111111', userId = 'public-fixture-owner', otherUserId = 'public-fixture-member'
const workspaceId = '10000000-0000-4000-8000-000000000001'
const publicResource = 'http://localhost:3000/mcp/weavz/openai', fullResource = 'http://localhost:3000/mcp/weavz'
const redirectUri = 'http://127.0.0.1:9578/callback', verifier = 'public-fixture-verifier-abcdefghijklmnopqrstuvwxyz-0123456789'
const auth = { api: { getSession: async () => ({ session: { id: 'public-session' }, user: { id: userId, name: 'Owner' } }) } } as unknown as Auth
const otherAuth = { api: { getSession: async () => ({ session: { id: 'other-session' }, user: { id: otherUserId, name: 'Member' } }) } } as unknown as Auth
const app = createTestApp(runtime, { auth })
const anonymous = createTestApp(runtime)
const csrf = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
const key = `wvz_${'c'.repeat(64)}`
let serverId = '', created = false
let publicToken: any, fullToken: any
const clients = new Set<any>()
migrationDb?.$client.on('connect', client => { clients.add(client); client.once('end', () => clients.delete(client)) })
async function oauth(resource: string, scope = 'mcp:tools', currentApp = app, selectedWorkspace: string | null = workspaceId) {
  const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  const params = new URLSearchParams({ response_type: 'code', client_id: 'public-client', redirect_uri: redirectUri, resource, code_challenge: challenge, code_challenge_method: 'S256', scope })
  if (selectedWorkspace) params.set('workspace_id', selectedWorkspace)
  const page = await currentApp.request('/oauth/authorize?' + params)
  if (page.status !== 200) return { response: page }
  const html = await page.text()
  const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^\"]+)"`))![1].replaceAll('&amp;', '&').replaceAll('&#39;', "'").replaceAll('&quot;', '"')
  const approved = await currentApp.request('/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ return_url: field('return_url'), consent_token: field('consent_token'), decision: 'approve' }) })
  expect(approved.status, await approved.clone().text()).toBe(302)
  const code = new URL(approved.headers.get('location')!).searchParams.get('code')!
  if (resource === publicResource) {
    expect(code).toMatch(/^mcpac_[a-f0-9]{64}$/)
    // The exact lookup used by the previous production token endpoint must miss.
    expect(await db!.select().from(mcpOAuthAuthorizationCodes).where(eq(mcpOAuthAuthorizationCodes.codeHash, await hashToken(code)))).toHaveLength(0)
    // Prefixing the code with a known plaintext domain must not bypass isolation.
    expect(await db!.select().from(mcpOAuthAuthorizationCodes).where(eq(mcpOAuthAuthorizationCodes.codeHash, await hashToken(`weavz:mcp:${OPENAI_PUBLIC_PROFILE}:authorization-code:${code}`)))).toHaveLength(0)
    expect(await hashMcpOAuthAuthorizationCode(code)).not.toMatch(/^[a-f0-9]{64}$/)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes).where(eq(mcpOAuthAuthorizationCodes.codeHash, await hashMcpOAuthAuthorizationCode(code)))).toHaveLength(1)
  } else {
    expect(code).toMatch(/^mcpc_[a-f0-9]{64}$/)
    expect(await db!.select().from(mcpOAuthAuthorizationCodes).where(eq(mcpOAuthAuthorizationCodes.codeHash, await hashToken(code)))).toHaveLength(1)
  }
  const response = await exchange({ grant_type: 'authorization_code', client_id: 'public-client', redirect_uri: redirectUri, resource, code, code_verifier: verifier })
  return { response, token: await response.clone().json(), html }
}
function exchange(body: Record<string, string>) {
  return anonymous.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
}
async function protocol(token: any, method: string, params: Record<string, unknown> = {}, path = '/mcp/weavz/openai') {
  const response = await anonymous.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return { response, body: response.headers.get('content-type')?.includes('json') ? await response.json() as any : { text: await response.text() } }
}
const call = (name: string, args: Record<string, unknown> = {}, token = publicToken) => protocol(token, 'tools/call', { name, arguments: args })
async function decision(id: string, action = 'approve', currentApp = app, credentials: Record<string, string> = {}) {
  return currentApp.request(`/api/v1/approvals/${id}/${action}`, { method: 'POST', headers: { ...csrf, ...credentials }, body: '{}' })
}
const write = (path: string, content: string, token = publicToken) => call('files__write_file', { path, content }, token)
function approval(result: any) { return result.body.result.structuredContent.approval }

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create database "${namespace}"`)); created = true
  await migrate(migrationDb!, { migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)) })
  await db.insert(organizations).values({ id: orgId, name: 'Public connector fixture', slug: 'public-fixture' })
  await db.insert(users).values([{ id: userId, name: 'Owner', email: 'public-owner@example.test' }, { id: otherUserId, name: 'Member', email: 'public-member@example.test' }])
  await db.insert(members).values([{ id: 'public-owner-membership', organizationId: orgId, userId, role: 'owner' }, { id: 'public-member-membership', organizationId: orgId, userId: otherUserId, role: 'member' }])
  await db.insert(sessions).values([{ id: 'public-session', userId, token: 'fixture-public-session', activeOrganizationId: orgId, expiresAt: new Date(Date.now() + 3600_000) }, { id: 'other-session', userId: otherUserId, token: 'fixture-member-session', activeOrganizationId: orgId, expiresAt: new Date(Date.now() + 3600_000) }])
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Public fixture', slug: 'public-fixture' })
  const server = await db.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId }))
  serverId = server.id
  await db.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'storage', alias: 'files', connectionStrategy: 'per_user', settings: { persistence: { scope: 'end_user' } } })
  await db.insert(workspaceIntegrations).values({ workspaceId, integrationName: 'storage', alias: 'a'.repeat(64), connectionStrategy: 'per_user', enabledActions: ['read_file'] })
  await syncAllWorkspaceIntegrationsToServer(db, workspaceId, serverId)
  await db.insert(mcpServerTools).values({ mcpServerId: serverId, integrationName: 'stripe', integrationAlias: 'payments', actionName: 'create_transfer' })
  await db.insert(mcpOAuthClients).values({ clientId: 'public-client', clientName: 'Synthetic client', redirectUris: [redirectUri], grantTypes: ['authorization_code', 'refresh_token'], responseTypes: ['code'], scopes: ['mcp:tools', 'mcp:code'] })
  await db.insert(apiKeys).values({ orgId, name: 'Fixture approver API', keyHash: await hashApiKeyForStorage(key), keyPrefix: 'wvz_fixture', permissions: { scope: 'org', approvals: { decide: true } } })
  const result = await oauth(publicResource); expect(result.response.status, await result.response.clone().text()).toBe(200); publicToken = result.token
  const full = await oauth(fullResource, 'mcp:tools mcp:code'); expect(full.response.status).toBe(200); fullToken = full.token
}, 60_000)

afterAll(async () => {
  const closed = [...clients].map(client => new Promise<void>(resolve => client.once('end', resolve)))
  await nodeDb?.$client.end(); await migrationDb?.$client.end(); await Promise.all(closed)
  if (admin) { if (created) await admin.execute(sql.raw(`drop database if exists "${namespace}"`)); await admin.$client.end() }
})

describe.skipIf(!db)('public connector at actual OAuth/HTTP/PostgreSQL boundaries', () => {
  it('has independent metadata, tools-only consent and one unchanged canonical endpoint', async () => {
    const metadata = await app.request('/.well-known/oauth-protected-resource/mcp/weavz/openai')
    expect(await metadata.json()).toMatchObject({ resource: publicResource, scopes_supported: ['mcp:tools'] })
    expect((await db!.select().from(mcpServers))).toHaveLength(1)
    // OSS canonical workspaces intentionally default to Tool Mode.
    expect((await db!.select().from(mcpServers))[0]).toMatchObject({ mode: 'TOOLS', isCanonical: true })
    const rejected = await oauth(publicResource, 'mcp:tools mcp:code')
    expect(rejected.response.status).toBe(400)
    const publicRow = (await db!.select().from(mcpOAuthTokens).where(eq(mcpOAuthTokens.tokenHash, await hashToken(publicToken.access_token))))[0]
    expect(publicRow).toMatchObject({ issuedBy: OPENAI_PUBLIC_ACCESS_ISSUER, scopes: ['mcp:tools'] })
    expect(publicToken.access_token).toMatch(/^mcpa_[a-f0-9]{64}$/)
    expect(publicToken.refresh_token).toMatch(/^mcpar_[a-f0-9]{64}$/)
    expect(fullToken.access_token).toMatch(/^mcpo_[a-f0-9]{64}$/)
    expect(fullToken.refresh_token).toMatch(/^mcpr_[a-f0-9]{64}$/)
    const initialized = await protocol(publicToken, 'initialize')
    expect(initialized.body.result.capabilities.tools.listChanged).toBe(false)
  })
  it('rejects public tokens at every unrestricted protocol route and REST shortcut, and full tokens at the public route', async () => {
    for (const path of ['/mcp/weavz', `/mcp/srv_${serverId}`]) expect((await protocol(publicToken, 'tools/list', {}, path)).response.status, path).toBe(401)
    expect((await protocol(fullToken, 'tools/list')).response.status).toBe(401)
    const files = await anonymous.request('/api/v1/files', { headers: { Authorization: `Bearer ${publicToken.access_token}` } })
    expect(files.status).toBe(401)
    expect(await validateMcpAuthByBearer(db!, publicToken.access_token)).toBeNull()
    expect(await validateMcpAuthByBearer(db!, publicToken.access_token, OPENAI_PUBLIC_PROFILE)).not.toBeNull()
  })
  it('requires both the public opaque prefix and the server-owned issuer marker', async () => {
    const principal = await validateMcpAuthByBearer(db!, publicToken.access_token, OPENAI_PUBLIC_PROFILE)
    const legacyAccess = generateMcpOAuthAccessToken()
    const mismatchedAccess = generateMcpOAuthAccessToken(OPENAI_PUBLIC_PROFILE)
    const legacyRefresh = 'mcpr_' + 'd'.repeat(64)
    const identity = { orgId, mcpServerId: serverId, workspaceId, endUserId: principal!.endUserId, scopes: ['mcp:tools'], expiresAt: new Date(Date.now() + 60_000) }
    await db!.insert(mcpOAuthTokens).values([
      { ...identity, tokenHash: await hashToken(legacyAccess), tokenPrefix: legacyAccess.slice(0, 12), issuedBy: OPENAI_PUBLIC_ACCESS_ISSUER },
      { ...identity, tokenHash: await hashToken(mismatchedAccess), tokenPrefix: mismatchedAccess.slice(0, 12), issuedBy: 'mcp_oauth' },
      { ...identity, tokenHash: await hashToken(legacyRefresh), tokenPrefix: legacyRefresh.slice(0, 12), issuedBy: OPENAI_PUBLIC_REFRESH_ISSUER },
    ])
    for (const access_token of [legacyAccess, mismatchedAccess]) {
      expect((await protocol({ access_token }, 'tools/list')).response.status).toBe(401)
      expect((await protocol({ access_token }, 'tools/list', {}, '/mcp/weavz')).response.status).toBe(401)
    }
    expect((await exchange({ grant_type: 'refresh_token', refresh_token: legacyRefresh, resource: fullResource })).status).toBe(400)
    const legacyCode = 'mcpc_' + 'e'.repeat(64)
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    await db!.insert(mcpOAuthAuthorizationCodes).values({ ...identity, codeHash: await hashToken(legacyCode), clientId: 'public-client', redirectUri, resource: publicResource, codeChallenge: challenge, codeChallengeMethod: 'S256' })
    expect((await exchange({ grant_type: 'authorization_code', code: legacyCode, client_id: 'public-client', redirect_uri: redirectUri, code_verifier: verifier, resource: publicResource })).status).toBe(400)
  })
  it('exposes individual typed operations and correct annotations; rejects cached generic tools and hidden transfer calls', async () => {
    const { body } = await protocol(publicToken, 'tools/list')
    const names = body.result.tools.map((tool: any) => tool.name)
    expect(names).toContain('files__write_file'); expect(names).toContain('files__read_file')
    expect(names).toContain('weavz_create_skill'); expect(names).not.toContain('weavz_save_skill')
    for (const tool of body.result.tools) for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) expect(typeof tool.annotations[hint]).toBe('boolean')
    for (const name of ['weavz_execute', 'weavz_call_action', 'weavz_app', 'weavz_add_integration', 'payments__create_transfer', 'files__custom_api_call', 'files__list_paths']) expect((await call(name, { id: 'payments.create_transfer', code: 'return 1' })).body.error?.code).toBe(-32602)
    expect((await call('files__read_file', { path: 'a', auth: 'override' })).body.error?.code).toBe(-32602)
    const full = await protocol(fullToken, 'tools/list', {}, '/mcp/weavz')
    const fullNames = full.body.result.tools.map((tool: any) => tool.name)
    // The unrestricted endpoint is still Tool Mode for a newly created OSS workspace.
    expect(fullNames).toContain('files__write_file')
    expect(fullNames).not.toContain('weavz_execute')
  })
  it('dispatches compact tool names without changing the stored long alias', async () => {
    const [tool] = await db!.select().from(mcpServerTools).where(eq(mcpServerTools.integrationAlias, 'a'.repeat(64)))
    const name = publicToolName(tool)
    expect(name.length).toBeLessThanOrEqual(64)
    await syncAllWorkspaceIntegrationsToServer(db!, workspaceId, serverId)
    const [resynced] = await db!.select().from(mcpServerTools).where(eq(mcpServerTools.integrationAlias, 'a'.repeat(64)))
    expect(resynced.id).not.toBe(tool.id)
    expect(publicToolName(resynced)).toBe(name)
    expect((await call(name, { path: 'not-created.txt' })).body.result.content[0].text).toContain('"exists": false')
    expect((await db!.select().from(mcpServerTools).where(eq(mcpServerTools.id, resynced.id)))[0].integrationAlias).toBe('a'.repeat(64))
  })
  it('rejects stale synced tools, changed aliases, and manually inserted legacy credential bindings', async () => {
    const [alias] = await db!.select().from(workspaceIntegrations).where(eq(workspaceIntegrations.alias, 'files'))
    await db!.update(workspaceIntegrations).set({ enabledActions: [] }).where(eq(workspaceIntegrations.id, alias.id))
    expect((await call('files__read_file', { path: 'approved.txt' })).body.error.code).toBe(-32602)
    await db!.update(workspaceIntegrations).set({ enabledActions: null, alias: 'renamed_files' }).where(eq(workspaceIntegrations.id, alias.id))
    expect((await call('files__read_file', { path: 'approved.txt' })).body.error.code).toBe(-32602)
    await db!.update(workspaceIntegrations).set({ alias: 'files' }).where(eq(workspaceIntegrations.id, alias.id))
    await db!.insert(mcpServerTools).values({ mcpServerId: serverId, integrationName: 'storage', integrationAlias: 'legacy_owner_files', actionName: 'read_file' })
    expect((await call('legacy_owner_files__read_file', { path: 'approved.txt' })).body.error.code).toBe(-32602)
    expect((await call('files__read_file', { path: 'not-created.txt' })).body.result.isError).not.toBe(true)
  })
  it('serves only the public UI and safe presentation resource, including a text fallback', async () => {
    const opened = await call('weavz_open_app')
    expect(opened.body.result._meta.ui.resourceUri).toBe(PUBLIC_APP_URI)
    expect(opened.body.result.structuredContent.dashboardUrl).toBe(`http://localhost:3000/connections?workspaceId=${workspaceId}`)
    expect(opened.body.result.structuredContent.skillsUrl).toBe(`http://localhost:3000/skills?workspaceId=${workspaceId}`)
    expect(opened.body.result.content[0].text).not.toContain('payments')
    const resource = await protocol(publicToken, 'resources/read', { uri: PUBLIC_APP_URI })
    expect(resource.body.result.contents[0].text).toContain('Review approvals')
    expect(resource.body.result.contents[0].text).not.toContain('weavz_add_integration')
    const hidden = await protocol(publicToken, 'resources/read', { uri: 'ui://weavz/connector-v2.html' })
    expect(hidden.body.error.code).toBe(-32602)
  })
  it('forces human confirmation without policies and denies API/service/other-user decisions', async () => {
    const result = await write('approved.txt', 'exact contents')
    const pending = approval(result)
    const [request] = await db!.select().from(approvalRequests).where(eq(approvalRequests.id, pending.id))
    expect(request).toMatchObject({ policyId: null, requestedByType: 'mcp_openai_public_v1', approvalAccessMode: 'dashboard_only', approvalTokenHash: null })
    expect(request.approverSpec).toEqual([{ type: 'end_user' }])
    expect((await decision(pending.id, 'approve', anonymous, { Authorization: `Bearer ${key}` })).status).toBe(403)
    expect((await decision(pending.id, 'approve', anonymous, { 'X-Service-Key': runtime.config.serviceKey!, 'X-Org-ID': orgId })).status).toBe(403)
    expect((await decision(pending.id, 'approve', createTestApp(runtime, { auth: otherAuth }))).status).toBe(403)
    expect((await decision(pending.id)).status).toBe(200)
    const changed = await write('approved.txt', 'different contents')
    expect(approval(changed).id).not.toBe(pending.id)
    const resumed = await write('approved.txt', 'exact contents')
    expect(resumed.body.result.isError).not.toBe(true)
    expect(resumed.body.result.structuredContent?.status).not.toBe('approval_required')
    const read = await call('files__read_file', { path: 'approved.txt' })
    expect(read.body.result.content[0].text).toContain('exact contents')
    expect((await db!.select().from(approvalReceipts)).some(row => row.consumedAt)).toBe(true)
    expect(approval(await write('approved.txt', 'exact contents')).id).not.toBe(pending.id)
  })
  it('rejects a non-human receipt produced by an older runtime before executing a public write', async () => {
    const waiting = approval(await write('legacy-approval.txt', 'human confirmation still required'))
    const [request] = await db!.select().from(approvalRequests).where(eq(approvalRequests.id, waiting.id))
    // Simulate the old approval handler, which does not recognize this requester marker.
    await db!.update(approvalRequests).set({ status: 'approved' }).where(eq(approvalRequests.id, request.id))
    const [legacy] = await db!.insert(approvalReceipts).values(await buildApprovalReceiptInsert(request, { actorType: 'api_key', actorId: 'legacy-api-actor' })).returning()
    const retry = approval(await write('legacy-approval.txt', 'human confirmation still required'))
    expect(retry.id).not.toBe(waiting.id)
    expect((await db!.select().from(approvalReceipts).where(eq(approvalReceipts.id, legacy.id)))[0].consumedAt).toBeNull()
    expect((await call('files__read_file', { path: 'legacy-approval.txt' })).body.result.content[0].text).toContain('"exists": false')
    expect((await decision(retry.id)).status).toBe(200)
    expect((await write('legacy-approval.txt', 'human confirmation still required')).body.result.isError).not.toBe(true)
  })
  it('does not execute denied, expired, or workspace-blocked writes', async () => {
    const rejected = approval(await write('denied.txt', 'never stored'))
    expect((await decision(rejected.id, 'reject')).status).toBe(200)
    expect(approval(await write('denied.txt', 'never stored')).id).not.toBe(rejected.id)
    const expired = approval(await write('expired.txt', 'never stored'))
    await db!.update(approvalRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(approvalRequests.id, expired.id))
    expect((await decision(expired.id)).status).toBe(409)
    await db!.insert(approvalPolicies).values({ orgId, workspaceId, name: 'Block file removal', decision: 'block', integrationNames: ['storage'], actionNames: ['delete_file'] })
    const blocked = await call('files__delete_file', { path: 'approved.txt' })
    expect(blocked.body.result.structuredContent.status).toBe('blocked')
    expect((await call('files__read_file', { path: 'denied.txt' })).body.result.content[0].text).toContain('"exists": false')
  })
  it('separates Skill create/update and requires a one-time confirmation for replacements', async () => {
    const content = { slug: 'review-skill', name: 'Review skill', markdown: '# Instructions\nSummarize only.' }
    const created = await call('weavz_create_skill', content)
    expect(created.body.result.isError, JSON.stringify(created.body)).not.toBe(true)
    const skill = created.body.result.structuredContent.skill
    expect((await call('weavz_create_skill', { ...content, skillId: skill.id, expectedVersion: 1 })).body.error.code).toBe(-32602)
    const replacement = { ...content, skillId: skill.id, expectedVersion: skill.version, markdown: '# Instructions\nUse citations.' }
    const waiting = approval(await call('weavz_update_skill', replacement))
    expect((await decision(waiting.id)).status).toBe(200)
    const updated = await call('weavz_update_skill', replacement)
    expect(updated.body.result.structuredContent.skill.version).toBe(skill.version + 1)
  })
  it('preserves bounded human review access when the agent API budget is exhausted', async () => {
    const waiting = approval(await write('rate-limited.txt', 'not executed by a dashboard approval'))
    const previousKey = runtime.config.stripeSecretKey, previousLimiter = runtime.rateLimiter
    const checks: Array<{ key: string; limit: number }> = []
    let dashboardExhausted = false
    runtime.config.stripeSecretKey = 'sk_test_owned_fixture'
    runtime.rateLimiter = { check: async (key, limit) => {
      checks.push({ key, limit })
      return { allowed: key.startsWith('rate:dashboard:') && !dashboardExhausted, resetAt: Math.floor(Date.now() / 1000) + 60 }
    } }
    try {
      expect((await protocol(publicToken, 'tools/list')).response.status).toBe(429)
      expect((await anonymous.request('/api/v1/approvals', { headers: { 'X-User-ID': userId, 'X-Requested-With': 'XMLHttpRequest' } })).status).toBe(401)
      expect((await anonymous.request('/api/v1/approvals', { headers: { Authorization: `Bearer ${key}` } })).status).toBe(429)
      const inbox = await app.request(`/api/v1/approvals?workspaceId=${workspaceId}`)
      expect(inbox.status).toBe(200)
      expect(inbox.headers.get('X-RateLimit-Limit')).toBe('600')
      const anotherPerson = createTestApp(runtime, { auth: otherAuth })
      expect((await anotherPerson.request('/api/v1/approvals')).status).toBe(200)
      expect((await decision(waiting.id, 'approve', anotherPerson)).status).toBe(403)
      expect((await decision(waiting.id)).status).toBe(200)
      // A session does not bypass plan limits for action execution or mutation.
      expect((await app.request('/api/v1/actions/execute', { method: 'POST', headers: csrf, body: '{}' })).status).toBe(429)
      expect(checks).toContainEqual({ key: `rate:${orgId}`, limit: 60 })
      expect(checks).toContainEqual({ key: `rate:dashboard:${JSON.stringify([orgId, userId])}`, limit: 600 })
      expect(checks).toContainEqual({ key: `rate:dashboard:${JSON.stringify([orgId, otherUserId])}`, limit: 600 })
      dashboardExhausted = true
      const bounded = await app.request('/api/v1/approvals')
      expect(bounded.status).toBe(429)
      expect(Number(bounded.headers.get('Retry-After'))).toBeGreaterThan(0)
    } finally {
      runtime.config.stripeSecretKey = previousKey
      runtime.rateLimiter = previousLimiter
    }
  })
  it('keeps people isolated and immediately rejects removed members or suspended workspaces', async () => {
    const other = await oauth(publicResource, 'mcp:tools', createTestApp(runtime, { auth: otherAuth }))
    expect(other.response.status).toBe(200)
    expect((await call('files__read_file', { path: 'approved.txt' }, other.token)).body.result.content[0].text).toContain('"exists": false')
    await db!.delete(members).where(eq(members.id, 'public-member-membership'))
    expect((await protocol(other.token, 'tools/list')).response.status).toBe(401)
    await db!.update(workspaces).set({ suspendedAt: new Date() }).where(eq(workspaces.id, workspaceId))
    expect((await protocol(publicToken, 'tools/list')).response.status).toBe(401)
    await db!.update(workspaces).set({ suspendedAt: null }).where(eq(workspaces.id, workspaceId))
  })
  it('rotates public refresh tokens without widening resource/scope, rejects reuse and cross-profile exchange', async () => {
    for (const resource of [fullResource, `http://localhost:3000/mcp/srv_${serverId}`]) expect((await exchange({ grant_type: 'refresh_token', refresh_token: publicToken.refresh_token, resource })).status).toBe(400)
    expect((await exchange({ grant_type: 'refresh_token', refresh_token: fullToken.refresh_token, resource: publicResource })).status).toBe(400)
    const rotated = await exchange({ grant_type: 'refresh_token', refresh_token: publicToken.refresh_token })
    expect(rotated.status).toBe(200)
    const next = await rotated.json() as any
    expect(next).toMatchObject({ resource: publicResource, scope: 'mcp:tools' })
    expect(next.access_token).toMatch(/^mcpa_[a-f0-9]{64}$/)
    expect(next.refresh_token).toMatch(/^mcpar_[a-f0-9]{64}$/)
    expect((await protocol(next, 'tools/list')).response.status).toBe(200)
    expect((await protocol(next, 'tools/list', {}, '/mcp/weavz')).response.status).toBe(401)
    expect((await exchange({ grant_type: 'refresh_token', refresh_token: publicToken.refresh_token })).status).toBe(400)
    const row = (await db!.select().from(mcpOAuthTokens).where(eq(mcpOAuthTokens.tokenHash, await hashToken(next.refresh_token))))[0]
    expect(row.issuedBy).toBe(OPENAI_PUBLIC_REFRESH_ISSUER)
    publicToken = next
  })
  it('provisions a new user through the separate public flow without creating a second workspace server', async () => {
    const newUser = 'new-public-user'
    await db!.insert(users).values({ id: newUser, name: 'New user', email: 'new-public@example.test' })
    await db!.insert(sessions).values({ id: 'new-public-session', userId: newUser, token: 'new-public-fixture-session', expiresAt: new Date(Date.now() + 3600_000) })
    const newAuth = { api: { getSession: async () => ({ session: { id: 'new-public-session' }, user: { id: newUser, name: 'New user' } }) } } as unknown as Auth
    const connected = await oauth(publicResource, 'mcp:tools', createTestApp(runtime, { auth: newAuth }), null)
    expect(connected.response.status, await connected.response.clone().text()).toBe(200)
    const grant = await validateMcpAuthByBearer(db!, connected.token.access_token, OPENAI_PUBLIC_PROFILE)
    expect(grant).not.toBeNull()
    expect(await db!.select().from(mcpServers).where(eq(mcpServers.workspaceId, grant!.server.workspaceId!))).toHaveLength(1)
    const tools = (await protocol(connected.token, 'tools/list')).body.result.tools.map((tool: any) => tool.name)
    expect(tools).toContain('weavz_create_skill')
    expect(tools).not.toContain('weavz_execute')
  })
})
