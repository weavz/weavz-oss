import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { apiKeys, endUsers, mcpOAuthTokens, mcpServers, members, organizations, sessions, skills, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createSkill, deleteSkill, listSkills, readSkill, updateSkill, type SkillActor } from '../../src/lib/skills/service'
import { handleSkillToolCall } from '../../src/lib/mcp/skill-tools'
import { hashToken } from '../../src/lib/mcp/protocol'
import { createMockRuntime, createTestApp } from '../helpers'

const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace = `skills_review_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const otherWorkspaceId = '33333333-3333-4333-8333-333333333333'
const foreignWorkspaceId = '44444444-4444-4444-8444-444444444444'
const endUserId = '55555555-5555-4555-8555-555555555555'
const otherEndUserId = '66666666-6666-4666-8666-666666666666'
const authUserId = 'random-auth-fixture-user'
const key = `wvz_${'c'.repeat(64)}`
const codeServerId = '77777777-7777-4777-8777-777777777777'
const toolsServerId = '88888888-8888-4888-8888-888888888888'
const ownToken = 'mcpo_own_skills_fixture'
const otherToken = 'mcpo_other_skills_fixture'
const codeOnlyToken = 'mcpo_code_only_skills_fixture'
const toolsToken = 'mcpo_tools_skills_fixture'
const actor: SkillActor = { type: 'mcp', orgId, workspaceId, endUserId }
const otherActor: SkillActor = { ...actor, endUserId: otherEndUserId }
const draft = { workspaceId, slug: 'weekly-report', name: 'Weekly report', description: 'Review selected records', markdown: '# Private fixture instructions\nRead the chosen records.', tags: ['reports'] }
const auth = { api: { getSession: async () => ({ session: { id: 'skills-session' }, user: { id: authUserId } }) } } as unknown as Auth
const csrfHeaders = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }

function ddl(table: any) {
  const columns = Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' ? `${type === 'uuid' ? ' default gen_random_uuid()' : ''} primary key`
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
        : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  })
  return `create table "${getTableName(table)}" (${columns.join(', ')})`
}
function runtime() { const value = createMockRuntime(); value.db = db!; return value }
function app(session = true) {
  const value = runtime()
  return { app: createTestApp(value, session ? { auth } : {}), runtime: value }
}
async function count() { return (await db!.select({ total: sql<number>`count(*)::int` }).from(skills))[0].total }

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable) && value !== skills).map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  // Apply the exact proposed additive SQL, including its real constraints and
  // indexes. No migration is applied outside this test's disposable schema.
  const migration = await readFile(new URL('../../drizzle/0043_product_skills.sql', import.meta.url), 'utf8')
  for (const statement of migration.split('--> statement-breakpoint')) if (statement.trim()) await db.execute(sql.raw(statement))
  await db.insert(organizations).values([{ id: orgId, name: 'Skills fixture', slug: 'skills-fixture' }, { id: 'foreign-fixture-org', name: 'Foreign fixture', slug: 'foreign-fixture' }])
  await db.insert(workspaces).values([
    { id: workspaceId, orgId, name: 'Skills fixture', slug: 'skills-fixture' },
    { id: otherWorkspaceId, orgId, name: 'Other fixture', slug: 'other-fixture' },
    { id: foreignWorkspaceId, orgId: 'foreign-fixture-org', name: 'Foreign fixture', slug: 'foreign-fixture' },
  ])
  await db.insert(endUsers).values([
    { id: endUserId, orgId, workspaceId, externalId: 'own-external', authUserId },
    { id: otherEndUserId, orgId, workspaceId, externalId: 'other-external', authUserId: 'other-auth-fixture-user' },
  ])
  await db.insert(sessions).values({ id: 'skills-session', userId: authUserId, activeOrganizationId: orgId, token: 'synthetic-session', expiresAt: new Date(Date.now() + 120_000) })
  await db.insert(members).values({ id: 'skills-membership', userId: authUserId, organizationId: orgId, role: 'owner' })
  await db.insert(apiKeys).values({ orgId, name: 'Scoped Skills fixture', keyHash: await hashApiKeyForStorage(key), keyPrefix: 'wvz_fixture', permissions: { scope: 'workspace', workspaceIds: [workspaceId] } })
  await db.insert(mcpServers).values([
    { id: codeServerId, orgId, workspaceId, endUserId: otherEndUserId, name: 'CODE Skills fixture', mode: 'CODE', authMode: 'oauth', settings: {} },
    { id: toolsServerId, orgId, workspaceId, endUserId: otherEndUserId, name: 'TOOLS Skills fixture', mode: 'TOOLS', authMode: 'oauth', settings: {} },
  ])
  for (const [token, owner, scopes, mcpServerId] of [
    [ownToken, endUserId, ['mcp:tools'], codeServerId],
    [otherToken, otherEndUserId, ['mcp:tools'], codeServerId],
    [codeOnlyToken, endUserId, ['mcp:code'], codeServerId],
    [toolsToken, endUserId, ['mcp:tools'], toolsServerId],
  ] as const) await db.insert(mcpOAuthTokens).values({ orgId, workspaceId, mcpServerId, endUserId: owner, tokenHash: await hashToken(token), scopes: [...scopes], expiresAt: new Date(Date.now() + 120_000) })
})
beforeEach(async () => {
  if (!db) return
  await db.execute(sql.raw('truncate skills'))
  await db.update(members).set({ role: 'owner' }).where(eq(members.id, 'skills-membership'))
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) { await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`)); await admin.$client.end() }
})

describe.skipIf(!db)('Skills real PostgreSQL authorization, version races and migration', () => {
  async function protocol(token: string, method: string, params?: unknown, serverId = codeServerId) {
    const response = await app(false).app.request(`/mcp/srv_${serverId}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) })
    expect(response.status).toBe(200)
    return await response.json() as any
  }
  it('isolates personal rows by exact tenant, workspace and actual MCP identity', async () => {
    const saved = await createSkill(runtime(), actor, draft)
    for (const [current, library] of [
      [otherActor, { workspaceId }],
      [actor, { workspaceId: otherWorkspaceId }],
      [{ ...actor, orgId: 'foreign-fixture-org' }, { workspaceId }],
    ] as const) {
      await expect(readSkill(runtime(), current, saved.skill.id, library)).rejects.toMatchObject({ status: expect.any(Number) })
    }
    expect((await listSkills(runtime(), otherActor, { workspaceId })).skills).toEqual([])
    await expect(updateSkill(runtime(), otherActor, saved.skill.id, { workspaceId, expectedVersion: 1, name: 'Stolen' })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    await expect(deleteSkill(runtime(), otherActor, saved.skill.id, { workspaceId, expectedVersion: 1 })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    expect((await readSkill(runtime(), actor, saved.skill.id, { workspaceId })).skill.version).toBe(1)
  })
  it('keeps metadata search free of instruction text and treats SQL wildcard characters literally', async () => {
    await createSkill(runtime(), actor, { ...draft, name: '100% complete', markdown: 'private-instruction-needle' })
    await createSkill(runtime(), actor, { ...draft, slug: 'other', name: 'Other', tags: ['other'] })
    const listed = await listSkills(runtime(), actor, { workspaceId, query: '%' })
    expect(listed.skills.map(row => row.name)).toEqual(['100% complete'])
    expect(JSON.stringify(listed)).not.toContain('private-instruction-needle')
    expect((await listSkills(runtime(), actor, { workspaceId, query: 'private-instruction-needle' })).skills).toEqual([])
    expect((await listSkills(runtime(), actor, { workspaceId, tag: 'reports' })).skills).toHaveLength(1)
  })
  it('blocks disabled instruction reads in the actual MCP adapter while allowing management reads', async () => {
    const saved = await createSkill(runtime(), actor, { ...draft, enabled: false })
    const result = await handleSkillToolCall(runtime(), actor, 'weavz_read_skill', { skillId: saved.skill.id })
    expect(result.isError).toBe(true); expect(result.structuredContent.code).toBe('SKILL_DISABLED')
    expect(JSON.stringify(result)).not.toContain(draft.markdown)
    expect((await listSkills(runtime(), actor, { workspaceId })).skills).toEqual([])
    expect((await readSkill(runtime(), actor, saved.skill.id, { workspaceId })).skill.markdown).toBe(draft.markdown)
  })
  it('permits shared reads by authorized external users but rechecks comma-separated manager roles before every write', async () => {
    await db!.update(members).set({ role: 'member, admin' }).where(eq(members.id, 'skills-membership'))
    const saved = await createSkill(runtime(), actor, { ...draft, scope: 'workspace' })
    expect((await readSkill(runtime(), otherActor, saved.skill.id, { workspaceId, scope: 'workspace' })).skill.id).toBe(saved.skill.id)
    await db!.update(members).set({ role: 'member' }).where(eq(members.id, 'skills-membership'))
    await expect(updateSkill(runtime(), actor, saved.skill.id, { workspaceId, scope: 'workspace', expectedVersion: 1, name: 'Changed' })).rejects.toMatchObject({ code: 'SKILL_MANAGER_REQUIRED' })
    expect((await readSkill(runtime(), actor, saved.skill.id, { workspaceId, scope: 'workspace' })).permissions.canWrite).toBe(false)
  })
  it('uses fresh session identity and rejects model or dashboard end-user overrides', async () => {
    const f = app()
    const saved = await f.app.request('/api/v1/skills', { method: 'POST', headers: csrfHeaders, body: JSON.stringify(draft) })
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(201)
    expect((await db!.select().from(skills))[0].endUserId).toBe(endUserId)
    expect((await f.app.request(`/api/v1/skills?workspaceId=${workspaceId}&endUserId=other-external`)).status).toBe(400)
    const forged = await handleSkillToolCall(runtime(), actor, 'weavz_search_skills', { endUserId: otherEndUserId })
    expect(forged.isError).toBe(true)
    await db!.delete(members).where(eq(members.id, 'skills-membership'))
    expect((await f.app.request(`/api/v1/skills?workspaceId=${workspaceId}`)).status).toBe(403)
    await db!.insert(members).values({ id: 'skills-membership', userId: authUserId, organizationId: orgId, role: 'owner' })
  })
  it('enforces real API-key workspace scope and external identities while rejecting service credentials', async () => {
    const saved = await createSkill(runtime(), actor, draft)
    const f = app(false); const headers = { Authorization: `Bearer ${key}` }
    expect((await f.app.request(`/api/v1/skills/${saved.skill.id}?workspaceId=${workspaceId}&endUserId=own-external`, { headers })).status).toBe(200)
    expect((await f.app.request(`/api/v1/skills/${saved.skill.id}?workspaceId=${workspaceId}&endUserId=${endUserId}`, { headers })).status).toBe(404)
    expect((await f.app.request(`/api/v1/skills?workspaceId=${otherWorkspaceId}&scope=workspace`, { headers })).status).toBe(403)
    expect((await f.app.request(`/api/v1/skills?workspaceId=${workspaceId}`, { headers: { 'X-Service-Key': f.runtime.config.serviceKey!, 'X-Org-ID': orgId } })).status).toBe(403)
  })
  it('rejects foreign-origin session writes before changing stored instructions', async () => {
    const response = await app().app.request('/api/v1/skills', { method: 'POST', headers: { ...csrfHeaders, Origin: 'https://foreign.example' }, body: JSON.stringify(draft) })
    expect(response.status).toBe(403); expect(await count()).toBe(0)
  })
  it.each([[ownToken, codeServerId], [toolsToken, toolsServerId]])('advertises Skills through the real OAuth HTTP protocol in CODE and TOOLS modes: %s', async (token, serverId) => {
    const result = await protocol(token, 'tools/list', undefined, serverId)
    expect(result.result.tools.filter((tool: any) => tool.name.includes('skill')).map((tool: any) => tool.name)).toEqual(['weavz_search_skills', 'weavz_read_skill', 'weavz_save_skill', 'weavz_delete_skill'])
  })
  it('uses the OAuth token’s end user instead of the stored server user for private search, explicit read and saves', async () => {
    const saved = await createSkill(runtime(), actor, draft)
    const listed = await protocol(ownToken, 'tools/call', { name: 'weavz_search_skills', arguments: {} })
    expect(listed.result.structuredContent.skills.map((row: any) => row.id)).toEqual([saved.skill.id])
    expect(JSON.stringify(listed)).not.toContain(draft.markdown)
    const own = await protocol(ownToken, 'tools/call', { name: 'weavz_read_skill', arguments: { skillId: saved.skill.id } })
    expect(own.result.structuredContent.skill.markdown).toBe(draft.markdown)
    const foreign = await protocol(otherToken, 'tools/call', { name: 'weavz_read_skill', arguments: { skillId: saved.skill.id } })
    expect(foreign.result.isError).toBe(true); expect(JSON.stringify(foreign)).not.toContain(draft.markdown)
    const save = await protocol(ownToken, 'tools/call', { name: 'weavz_save_skill', arguments: { slug: 'saved-through-token', name: 'Own token skill', markdown: 'Private token fixture' } })
    expect(save.result.isError).toBeUndefined()
    const savedId = save.result.structuredContent.skill.id
    expect((await db!.select().from(skills).where(eq(skills.id, savedId)))[0].endUserId).toBe(endUserId)
    const patch = { skillId: savedId, expectedVersion: 1, slug: 'saved-through-token', name: 'Updated', markdown: 'Updated private token fixture' }
    expect((await protocol(ownToken, 'tools/call', { name: 'weavz_save_skill', arguments: patch })).result.structuredContent.skill.version).toBe(2)
    expect((await protocol(ownToken, 'tools/call', { name: 'weavz_save_skill', arguments: patch })).result.structuredContent.code).toBe('SKILL_CONFLICT')
    expect((await protocol(ownToken, 'tools/call', { name: 'weavz_search_skills', arguments: { endUserId: otherEndUserId } })).result.structuredContent.code).toBe('VALIDATION_ERROR')
  })
  it('enforces mcp:tools and keeps OAuth bearer credentials out of customer Skills HTTP routes', async () => {
    const listed = await protocol(codeOnlyToken, 'tools/list')
    expect(listed.result.tools.some((tool: any) => tool.name.includes('skill'))).toBe(false)
    const denied = await protocol(codeOnlyToken, 'tools/call', { name: 'weavz_search_skills', arguments: {} })
    expect(denied.result.isError).toBe(true)
    expect((await app(false).app.request(`/api/v1/skills?workspaceId=${workspaceId}`, { headers: { Authorization: `Bearer ${ownToken}` } })).status).toBe(401)
  })
  it('serializes concurrent updates and preserves exactly one expected-version winner', async () => {
    const saved = await createSkill(runtime(), actor, draft)
    const attempts = await Promise.allSettled(['First', 'Second', 'Third'].map(name => updateSkill(runtime(), actor, saved.skill.id, { workspaceId, expectedVersion: 1, name })))
    expect(attempts.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter(value => value.status === 'rejected').map(value => value.reason.code)).toEqual(['SKILL_CONFLICT', 'SKILL_CONFLICT'])
    expect((await readSkill(runtime(), actor, saved.skill.id, { workspaceId })).skill.version).toBe(2)
    await expect(deleteSkill(runtime(), actor, saved.skill.id, { workspaceId, expectedVersion: 1 })).rejects.toMatchObject({ code: 'SKILL_CONFLICT' })
  })
  it('uses real partial unique indexes for same-library slugs while allowing personal/shared copies', async () => {
    const attempts = await Promise.allSettled([1, 2].map(() => createSkill(runtime(), actor, draft)))
    expect(attempts.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.find(value => value.status === 'rejected')).toMatchObject({ reason: { code: 'SKILL_SLUG_EXISTS', status: 409 } })
    await createSkill(runtime(), otherActor, draft)
    await createSkill(runtime(), actor, { ...draft, scope: 'workspace' })
    await expect(createSkill(runtime(), actor, { ...draft, scope: 'workspace' })).rejects.toMatchObject({ code: 'SKILL_SLUG_EXISTS', status: 409 })
    const own = (await listSkills(runtime(), actor, { workspaceId })).skills[0]
    await expect(updateSkill(runtime(), actor, own.id, { workspaceId, scope: 'workspace', expectedVersion: own.version, name: 'Moved' })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    expect(await count()).toBe(3)
  })
  it('keeps the library cap exact under simultaneous admissions', async () => {
    await db!.insert(skills).values(Array.from({ length: 199 }, (_, i) => ({ orgId, workspaceId, endUserId, scope: 'end_user' as const, slug: `existing-${i}`, name: 'Existing', markdown: 'Existing' })))
    const attempts = await Promise.allSettled([1, 2, 3].map(i => createSkill(runtime(), actor, { ...draft, slug: `new-${i}` })))
    expect(attempts.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter(value => value.status === 'rejected').every(value => value.reason.code === 'SKILL_LIBRARY_FULL')).toBe(true)
    expect(await count()).toBe(200)
  })
  it('keeps the organization cap exact across different personal libraries', async () => {
    const owners = Array.from({ length: 5 }, () => crypto.randomUUID())
    await db!.insert(endUsers).values(owners.map(id => ({ id, orgId, workspaceId, externalId: `capacity-${id}` })))
    await db!.insert(skills).values(Array.from({ length: 999 }, (_, i) => ({ orgId, workspaceId, endUserId: owners[Math.floor(i / 200)], scope: 'end_user' as const, slug: `existing-${i}`, name: 'Existing', markdown: 'Existing' })))
    const attempts = await Promise.allSettled([1, 2, 3].map(i => createSkill(runtime(), actor, { ...draft, slug: `new-${i}` })))
    expect(attempts.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter(value => value.status === 'rejected').every(value => value.reason.code === 'SKILL_ORGANIZATION_FULL')).toBe(true)
    expect(await count()).toBe(1000)
  })
  it.each([
    { scope: 'workspace', endUserId }, { scope: 'end_user', endUserId: null }, { scope: 'other', endUserId },
    { markdown: '' }, { markdown: 'é'.repeat(32769) }, { version: 0 }, { tags: { private: true } },
  ])('enforces actual migration check constraints for %j', async patch => {
    await expect(db!.insert(skills).values({ orgId, workspaceId, endUserId, scope: 'end_user', slug: 'invalid', name: 'Invalid', markdown: 'Valid', ...patch } as any)).rejects.toMatchObject({ cause: { code: '23514' } })
    expect(await count()).toBe(0)
  })
  it('enforces physical owner foreign keys and cascades only the deleted owner’s personal skills', async () => {
    await expect(db!.insert(skills).values({ orgId, workspaceId, endUserId: crypto.randomUUID(), scope: 'end_user', slug: 'missing-owner', name: 'Invalid', markdown: 'Valid' })).rejects.toMatchObject({ cause: { code: '23503' } })
    const id = crypto.randomUUID(); await db!.insert(endUsers).values({ id, orgId, workspaceId, externalId: 'delete-cascade-owner' })
    await db!.insert(skills).values({ orgId, workspaceId, endUserId: id, scope: 'end_user', slug: 'cascade', name: 'Cascade', markdown: 'Valid' })
    await createSkill(runtime(), actor, { ...draft, scope: 'workspace' })
    await db!.delete(endUsers).where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    expect((await db!.select().from(skills)).map(row => row.scope)).toEqual(['workspace'])
  })
})
