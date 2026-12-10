import { describe, expect, it } from 'vitest'
import { Hono } from 'hono'
import { getTableColumns, getTableName, SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { apiKeys, endUsers, mcpConnectorProfiles, mcpServers, members, sessions, skills, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage } from '@weavz/core/auth'
import { createMockAuthSession, createMockRuntime } from '../helpers'
import { createSkill, deleteSkill, listSkills, readSkill, updateSkill, type SkillActor } from '../../src/lib/skills/service'
import { getSkillTools, handleSkillToolCall } from '../../src/lib/mcp/skill-tools'
import skillRoutes from '../../src/routes/skills'
import { createSkillSchema } from '../../src/schemas/skills'

const ORG = 'org-fixture'
const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const OTHER_USER = '33333333-3333-4333-8333-333333333333'
const AUTH_USER = 'random-auth-user'
const input = { workspaceId: WORKSPACE, slug: 'account-brief', name: 'Account brief', markdown: '# Prepare a brief\nRead the selected records. Leave messages unsent.' }
const actor: SkillActor = { type: 'mcp', orgId: ORG, workspaceId: WORKSPACE, endUserId: USER }
const dialect = new PgDialect()

function fixture() {
  const runtime = createMockRuntime()
  runtime.config.publicUrl = 'https://platform.example.com'
  runtime.config.dashboardUrl = 'https://dashboard.example.com'
  const data = new Map<any, any[]>([
    [skills, []], [workspaces, [{ id: WORKSPACE, orgId: ORG }]],
    [endUsers, [
      { id: USER, orgId: ORG, workspaceId: WORKSPACE, externalId: 'customer-123', authUserId: AUTH_USER, email: 'same@example.com' },
      { id: OTHER_USER, orgId: ORG, workspaceId: WORKSPACE, externalId: 'self:untrusted-prefix', authUserId: 'someone-else', email: 'same@example.com' },
    ]],
    [members, [{ id: 'membership', organizationId: ORG, userId: AUTH_USER, role: 'member' }]],
    [mcpConnectorProfiles, []], [mcpServers, []], [apiKeys, []], [sessions, [{ id: 'test-session', userId: AUTH_USER, activeOrganizationId: ORG, expiresAt: new Date(Date.now() + 60000) }]],
  ])
  const queries: Array<{ table: string; sql: string; params: unknown[]; fields: any }> = []
  function matches(table: any, row: any, where?: SQL) {
    if (!where) return true
    const q = dialect.sqlToQuery(where)
    if (/\bfalse\b/.test(q.sql)) return false
    const fields = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, col]: any) => [col.name, key]))
    for (const term of q.sql.matchAll(/"([^"]+)"\."([^"]+)"\s*=\s*\$(\d+)/g)) {
      if (term[1] !== getTableName(table) || row[fields[term[2]]] !== q.params[Number(term[3]) - 1]) return false
    }
    for (const term of q.sql.matchAll(/"[^"]+"\."([^"]+)" is null/g)) if (row[fields[term[1]]] != null) return false
    for (const term of q.sql.matchAll(/"[^"]+"\."([^"]+)" > \$(\d+)/g)) if (row[fields[term[1]]] <= q.params[Number(term[2]) - 1]) return false
    const searches = [...q.sql.matchAll(/"[^"]+"\."([^"]+)" ilike \$(\d+)/g)]
    if (searches.length && !searches.some(term => {
      const pattern = String(q.params[Number(term[2]) - 1]).slice(1, -1).replace(/\\([\\%_])/g, '$1').toLowerCase()
      return String(row[fields[term[1]]]).toLowerCase().includes(pattern)
    })) return false
    if (q.sql.includes('@>')) {
      const term = q.sql.match(/@> \$(\d+)::jsonb/)
      if (!term || !JSON.parse(String(q.params[Number(term[1]) - 1])).every((tag: string) => row.tags.includes(tag))) return false
    }
    return true
  }
  function query(table: any, action: 'select' | 'insert' | 'update' | 'delete', selected?: any) {
    let where: SQL | undefined; let values: any; let limit = Infinity; let offset = 0
    const run = async () => {
      await Promise.resolve()
      const q = where ? dialect.sqlToQuery(where) : { sql: '', params: [] }
      queries.push({ table: getTableName(table), ...q, fields: selected })
      let rows = data.get(table) ?? []
      if (action === 'insert') {
        if (table === skills && rows.some(row => row.orgId === values.orgId && row.workspaceId === values.workspaceId && row.scope === values.scope && row.endUserId === values.endUserId && row.slug === values.slug)) throw Object.assign(new Error('duplicate'), { code: '23505' })
        const created = { id: crypto.randomUUID(), description: '', tags: [], enabled: true, version: 1, createdAt: new Date(), updatedAt: new Date(), ...values }
        rows.push(created); data.set(table, rows); rows = [created]
      } else rows = rows.filter(row => matches(table, row, where))
      if (action === 'update') for (const row of rows) for (const [key, value] of Object.entries(values)) {
        if (value instanceof SQL) {
          const compiled = dialect.sqlToQuery(value)
          row[key] += Number(compiled.params[0] ?? compiled.sql.match(/\+\s*(\d+)/)?.[1])
        } else row[key] = value
      }
      if (action === 'delete') data.set(table, data.get(table)!.filter(row => !rows.includes(row)))
      if (selected?.total instanceof SQL) return [{ total: rows.length }]
      return rows.slice(offset, offset + limit).map(row => {
        if (!selected) return structuredClone(row)
        const columns = getTableColumns(table)
        return Object.fromEntries(Object.entries(selected).map(([name, column]) => {
          // The real auth middleware left-joins current organization membership.
          const value = table === sessions && name === 'role'
            ? data.get(members)!.find(member => member.organizationId === row.activeOrganizationId && member.userId === row.userId)?.role
            : row[Object.keys(columns).find(key => (columns as any)[key] === column)!]
          return [name, structuredClone(value)]
        }))
      })
    }
    const chain: any = {
      where(value: SQL) { where = value; return chain }, orderBy() { return chain }, innerJoin() { return chain }, leftJoin() { return chain },
      limit(value: number) { limit = value; return chain }, offset(value: number) { offset = value; return chain },
      values(value: any) { values = value; return chain }, set(value: any) { values = value; return chain },
      onConflictDoNothing() { return chain }, returning(value?: any) { selected = value; return run() },
      then(resolve: any, reject: any) { return run().then(resolve, reject) },
    }
    return chain
  }
  const locks = new Map<string, Promise<void>>()
  const db: any = {
    select: (columns: any) => ({ from: (table: any) => query(table, 'select', columns) }),
    insert: (table: any) => query(table, 'insert'), update: (table: any) => query(table, 'update'), delete: (table: any) => query(table, 'delete'),
    transaction: async (action: any) => {
      let release: (() => void) | undefined; let snapshot: Map<any, any[]> | undefined
      const tx = { ...db, execute: async (statement: SQL) => {
        const compiled = dialect.sqlToQuery(statement)
        expect(compiled.sql).toContain('pg_advisory_xact_lock')
        const name = String(compiled.params[0]); const prior = locks.get(name) ?? Promise.resolve()
        const next = new Promise<void>(resolve => { release = resolve }); locks.set(name, prior.then(() => next))
        await prior; snapshot = new Map([...data].map(([table, rows]) => [table, structuredClone(rows)])); return []
      } }
      try { return await action(tx) } catch (error) { if (snapshot) for (const [table, rows] of snapshot) data.set(table, rows); throw error } finally { release?.() }
    },
  }
  runtime.db = db
  function app(auth = true) {
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('runtime', runtime); if (auth) c.set('auth', createMockAuthSession(AUTH_USER)); await next() })
    app.route('/', skillRoutes)
    return app
  }
  return { runtime, data, queries, app, rows: () => data.get(skills)!, role: (role: string) => { data.get(members)![0].role = role } }
}

describe('Skills library authorization and content', () => {
  it('creates private by default and returns content only on an explicit read', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    expect(saved.skill).toMatchObject({ scope: 'end_user', version: 1, slug: input.slug })
    const list = await listSkills(f.runtime, actor, { workspaceId: WORKSPACE })
    expect(list.skills).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain('Read the selected records')
    expect(f.queries.filter(q => q.table === 'skills' && q.fields && !q.fields.total).every(q => !('markdown' in q.fields))).toBe(true)
    const read = await readSkill(f.runtime, actor, saved.skill.id, { workspaceId: WORKSPACE })
    expect(read.skill.markdown).toBe(input.markdown)
    expect(read.instructionNotice).toContain('does not run actions')
  })
  it.each(['orgId', 'workspaceId', 'endUserId'] as const)('denies foreign MCP %s and never reads another private skill', async key => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    const other = { ...actor, [key]: key === 'orgId' ? 'other-org' : OTHER_USER }
    await expect(readSkill(f.runtime, other, saved.skill.id, { workspaceId: WORKSPACE })).rejects.toMatchObject({ status: key === 'workspaceId' ? 403 : 404 })
  })
  it('allows authorized external MCP users to read shared skills, without granting shared writes', async () => {
    const f = fixture(); f.role('owner')
    const shared = await createSkill(f.runtime, actor, { ...input, scope: 'workspace' })
    const external = { ...actor, endUserId: OTHER_USER }
    expect((await readSkill(f.runtime, external, shared.skill.id, { workspaceId: WORKSPACE, scope: 'workspace' })).skill.id).toBe(shared.skill.id)
    await expect(updateSkill(f.runtime, external, shared.skill.id, { workspaceId: WORKSPACE, scope: 'workspace', expectedVersion: 1, name: 'Changed' })).rejects.toMatchObject({ code: 'SKILL_MANAGER_REQUIRED' })
  })
  it('requires an existing authenticated MCP end user even for shared reads', async () => {
    const f = fixture()
    await expect(listSkills(f.runtime, { ...actor, endUserId: 'missing' }, { workspaceId: WORKSPACE, scope: 'workspace' })).rejects.toMatchObject({ code: 'SKILL_IDENTITY_REQUIRED' })
  })
  it('checks shared manager membership fresh and accepts comma-separated manager roles', async () => {
    const f = fixture(); f.role('member, admin')
    const saved = await createSkill(f.runtime, actor, { ...input, scope: 'workspace' })
    f.role('member')
    await expect(deleteSkill(f.runtime, actor, saved.skill.id, { workspaceId: WORKSPACE, scope: 'workspace', expectedVersion: 1 })).rejects.toMatchObject({ code: 'SKILL_MANAGER_REQUIRED' })
    expect(f.rows()).toHaveLength(1)
  })
  it('uses exact session ownership and never merges a matching email or self prefix', async () => {
    const f = fixture(); const session: SkillActor = { type: 'session', orgId: ORG, authUserId: AUTH_USER }
    const saved = await createSkill(f.runtime, session, input)
    expect(f.rows()[0].endUserId).toBe(USER)
    await expect(readSkill(f.runtime, session, saved.skill.id, { workspaceId: WORKSPACE, endUserId: 'self:untrusted-prefix' })).rejects.toMatchObject({ code: 'SKILL_IDENTITY_REQUIRED' })
    f.data.set(members, [])
    await expect(readSkill(f.runtime, session, saved.skill.id, { workspaceId: WORKSPACE })).rejects.toMatchObject({ status: 403 })
  })
  it('keeps an empty personal read free of identity creation side effects', async () => {
    const f = fixture(); f.data.set(endUsers, [])
    const result = await listSkills(f.runtime, { type: 'session', orgId: ORG, authUserId: AUTH_USER }, { workspaceId: WORKSPACE })
    expect(result.skills).toEqual([]); expect(f.data.get(endUsers)).toEqual([])
  })
  it('searches metadata without matching private instruction text and handles disabled records explicitly', async () => {
    const f = fixture()
    await createSkill(f.runtime, actor, { ...input, markdown: 'private-instruction-needle', enabled: false })
    expect((await listSkills(f.runtime, actor, { workspaceId: WORKSPACE })).skills).toEqual([])
    expect((await listSkills(f.runtime, actor, { workspaceId: WORKSPACE, includeDisabled: 'true' })).skills).toHaveLength(1)
    expect((await listSkills(f.runtime, actor, { workspaceId: WORKSPACE, includeDisabled: 'true', query: 'private-instruction-needle' })).skills).toEqual([])
  })
  it('requires an external endUserId for API private access and enforces key workspace scope', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    const backend: SkillActor = { type: 'api_key', orgId: ORG, auth: { orgId: ORG, authMethod: 'api_key', permissions: { scope: 'workspace', workspaceIds: [WORKSPACE] } } }
    expect((await readSkill(f.runtime, backend, saved.skill.id, { workspaceId: WORKSPACE, endUserId: 'customer-123' })).skill.id).toBe(saved.skill.id)
    await expect(readSkill(f.runtime, backend, saved.skill.id, { workspaceId: WORKSPACE, endUserId: USER })).rejects.toMatchObject({ code: 'END_USER_NOT_FOUND' })
    await expect(readSkill(f.runtime, { ...backend, auth: { ...backend.auth, permissions: { scope: 'workspace', workspaceIds: [] } } }, saved.skill.id, { workspaceId: WORKSPACE, endUserId: 'customer-123' })).rejects.toMatchObject({ code: 'SCOPE_DENIED' })
  })
  it('protects raced edits and deletes with the expected version', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    const edits = await Promise.allSettled(['One', 'Two'].map(name => updateSkill(f.runtime, actor, saved.skill.id, { workspaceId: WORKSPACE, expectedVersion: 1, name })))
    expect(edits.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(edits.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'SKILL_CONFLICT' } })
    await expect(deleteSkill(f.runtime, actor, saved.skill.id, { workspaceId: WORKSPACE, expectedVersion: 1 })).rejects.toMatchObject({ code: 'SKILL_CONFLICT' })
    expect(f.rows()[0].version).toBe(2)
  })
  it('serializes library admissions and protects the fixed technical cap during a race', async () => {
    const f = fixture(); await createSkill(f.runtime, actor, input)
    const base = structuredClone(f.rows()[0]); f.data.set(skills, Array.from({ length: 199 }, (_, i) => ({ ...base, id: crypto.randomUUID(), slug: 'existing-' + i })))
    const result = await Promise.allSettled([1, 2, 3].map(n => createSkill(f.runtime, actor, { ...input, slug: 'new-' + n })))
    expect(result.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    expect(f.rows()).toHaveLength(200)
    expect(result.filter(value => value.status === 'rejected').every(value => value.reason.code === 'SKILL_LIBRARY_FULL')).toBe(true)
  })
  it('keeps ownership immutable and permits an explicit content copy into the shared library', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    f.role('owner')
    await expect(updateSkill(f.runtime, actor, saved.skill.id, { workspaceId: WORKSPACE, scope: 'workspace', expectedVersion: 1, name: 'Moved' })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    const copy = await createSkill(f.runtime, actor, { ...input, scope: 'workspace' })
    expect(copy.skill.id).not.toBe(saved.skill.id); expect(f.rows()).toHaveLength(2)
  })
  it.each(['update', 'delete'])('denies foreign personal %s without disclosing its version', async operation => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    const foreign = { ...actor, endUserId: OTHER_USER }
    const mutate = operation === 'delete' ? deleteSkill(f.runtime, foreign, saved.skill.id, { workspaceId: WORKSPACE, expectedVersion: 1 }) : updateSkill(f.runtime, foreign, saved.skill.id, { workspaceId: WORKSPACE, expectedVersion: 1, name: 'Foreign change' })
    await expect(mutate).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    expect(f.rows()[0]).toMatchObject({ name: input.name, version: 1 })
  })
  it('bounds UTF-8 bytes, tags, search and pagination without logging instructions', async () => {
    expect(createSkillSchema.safeParse({ ...input, markdown: 'é'.repeat(32768) }).success).toBe(true)
    expect(createSkillSchema.safeParse({ ...input, markdown: 'é'.repeat(32769) }).success).toBe(false)
    expect(createSkillSchema.safeParse({ ...input, tags: Array(13).fill('tag') }).success).toBe(false)
    const f = fixture()
    await expect(listSkills(f.runtime, actor, { workspaceId: WORKSPACE, limit: 51 })).rejects.toBeDefined()
    await expect(listSkills(f.runtime, actor, { workspaceId: WORKSPACE, query: 'x'.repeat(121) })).rejects.toBeDefined()
  })
})

describe('Skills HTTP and MCP boundaries', () => {
  it('keeps service keys and unauthenticated callers out of skills management', async () => {
    const f = fixture(); const app = f.app(false)
    expect((await app.request('/api/v1/skills?workspaceId=' + WORKSPACE)).status).toBe(401)
    expect((await app.request('/api/v1/skills?workspaceId=' + WORKSPACE, { headers: { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': '11111111-1111-4111-8111-111111111111' } })).status).toBe(403)
  })
  it('requires deliberate same-origin session writes and preserves drafts on conflict', async () => {
    const f = fixture(); const app = f.app()
    const blocked = await app.request('/api/v1/skills', { method: 'POST', headers: { Origin: 'https://attacker.example', 'content-type': 'text/plain' }, body: JSON.stringify(input) })
    expect(blocked.status).toBe(403); expect(f.rows()).toHaveLength(0)
    const created = await app.request('/api/v1/skills', { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', 'content-type': 'application/json' }, body: JSON.stringify(input) })
    expect(created.status).toBe(201)
    const saved = await created.json()
    const patch = (name: string) => app.request('/api/v1/skills/' + saved.skill.id, { method: 'PATCH', headers: { 'X-Requested-With': 'XMLHttpRequest', 'content-type': 'application/json' }, body: JSON.stringify({ workspaceId: WORKSPACE, expectedVersion: 1, name }) })
    expect((await patch('New name')).status).toBe(200)
    expect((await patch('Stale name')).status).toBe(409)
    expect(f.rows()[0].name).toBe('New name')
  })
  it('uses real API-key authentication but never accepts an internal UUID as external identity', async () => {
    const f = fixture(); const key = 'wvz_fixture'
    f.data.set(apiKeys, [{ id: 'key', orgId: ORG, keyHash: await hashApiKeyForStorage(key), permissions: { scope: 'workspace', workspaceIds: [WORKSPACE] } }])
    const response = await f.app(false).request('/api/v1/skills?workspaceId=' + WORKSPACE + '&endUserId=' + USER, { headers: { Authorization: 'Bearer ' + key } })
    expect(response.status).toBe(404)
  })
  it('preserves the HTTP MCP-token boundary even for a valid workspace bearer', async () => {
    const f = fixture(); const token = 'mcp_valid_fixture'
    f.data.set(mcpServers, [{ id: 'server', orgId: ORG, endUserId: USER, authMode: 'bearer', bearerTokenHash: await hashApiKeyForStorage(token) }])
    const response = await f.app(false).request('/api/v1/skills?workspaceId=' + WORKSPACE, { headers: { Authorization: 'Bearer ' + token } })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('AUTH_SCOPE_DENIED')
  })
  it('MCP discovery returns metadata only, then explicitly reads user-authored instructions', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, input)
    const search = await handleSkillToolCall(f.runtime, actor, 'weavz_search_skills', {})
    expect(JSON.stringify(search)).not.toContain(input.markdown)
    const read = await handleSkillToolCall(f.runtime, actor, 'weavz_read_skill', { skillId: saved.skill.id })
    expect(read.structuredContent).toMatchObject({ skill: { markdown: input.markdown } })
    expect(read.isError).toBeUndefined()
    expect(getSkillTools().filter(tool => ['weavz_search_skills', 'weavz_read_skill'].includes(tool.name)).every(tool => tool.annotations.readOnlyHint)).toBe(true)
    expect(getSkillTools().filter(tool => ['weavz_save_skill', 'weavz_delete_skill'].includes(tool.name)).every(tool => !tool.annotations.readOnlyHint && tool.annotations.destructiveHint)).toBe(true)
  })
  it('does not expose disabled instructions or allow tool inputs to replace token identity', async () => {
    const f = fixture(); const saved = await createSkill(f.runtime, actor, { ...input, enabled: false })
    const disabled = await handleSkillToolCall(f.runtime, actor, 'weavz_read_skill', { skillId: saved.skill.id })
    expect(disabled.isError).toBe(true); expect(JSON.stringify(disabled)).not.toContain(input.markdown)
    const forged = await handleSkillToolCall(f.runtime, actor, 'weavz_search_skills', { endUserId: OTHER_USER })
    expect(forged.isError).toBe(true)
  })
})
