import { mkdtemp, mkdir, readFile, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'

const source = process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_computer_fixture')) throw new Error('A disposable local weavz_computer_fixture database is required')
const name = `wvz_migration_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) { url.pathname = '/' + name; url.searchParams.delete('options') }
const db = url ? createCfDb(url.toString()) : null
let created = false
let baselineFolder: string | undefined
const folder = fileURLToPath(new URL('../../drizzle/', import.meta.url))
const journal = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'))
const orgId = 'migration-fixture-org'
const workspaceId = '11111111-1111-4111-8111-111111111111'
const endUserId = '22222222-2222-4222-8222-222222222222'
const aliasId = '33333333-3333-4333-8333-333333333333'
const connectionId = '44444444-4444-4444-8444-444444444444'
let baselineLedger: any[] = []
let beforeConnect: any[] = []
let afterConnect: any[] = []
async function rows(query: Parameters<NonNullable<typeof db>['execute']>[0]): Promise<any[]> {
  const value = await db!.execute(query)
  return Array.isArray(value) ? value : value.rows
}
async function legacySession(id: string, status = 'PENDING') {
  return rows(sql`insert into connect_sessions (id, org_id, workspace_id, workspace_integration_id, token_hash, integration_name, auth_method_key, connection_name, external_id, end_user_id, scope, status, connection_id, oauth_state, code_verifier, expires_at)
    values (${id}, ${orgId}, ${workspaceId}, ${aliasId}, ${'synthetic-hash-' + id}, 'fixture-app', 'api_key', 'Legacy fixture', ${'legacy-' + id}, ${endUserId}, 'USER', ${status}, ${status === 'COMPLETED' ? connectionId : null}, ${'state-' + id}, 'synthetic-verifier', now() + interval '1 hour') returning id`)
}
async function insertSkill(patch: Record<string, unknown> = {}) {
  const value = { orgId, workspaceId, endUserId, scope: 'end_user', slug: 'fixture', markdown: 'Synthetic fixture instructions', tags: [] as unknown, version: 1, ...patch }
  return rows(sql`insert into skills(org_id,workspace_id,end_user_id,scope,slug,name,markdown,tags,version)
    values (${value.orgId},${value.workspaceId},${value.endUserId},${value.scope},${value.slug},'Fixture',${value.markdown},${JSON.stringify(value.tags)}::jsonb,${value.version}) returning id`)
}

beforeAll(async () => {
  if (!admin || !db) return
  if (!/^wvz_migration_[a-f0-9]{32}$/.test(name)) throw new Error('Unsafe fixture database name')
  await admin.execute(sql.raw(`create database "${name}"`)); created = true
  baselineFolder = await mkdtemp(join(tmpdir(), 'weavz-baseline-migrations-'))
  await mkdir(join(baselineFolder, 'meta'))
  const baseline = { ...journal, entries: journal.entries.filter((entry: any) => entry.idx < 43) }
  await writeFile(join(baselineFolder, 'meta/_journal.json'), JSON.stringify(baseline))
  for (const entry of baseline.entries) await copyFile(join(folder, entry.tag + '.sql'), join(baselineFolder, entry.tag + '.sql'))
  await migrate(db, { migrationsFolder: baselineFolder })
  baselineLedger = await rows(sql`select hash,created_at from drizzle.__drizzle_migrations order by created_at`)
  await db.execute(sql`insert into organizations(id,name,slug) values (${orgId},'Migration fixture','migration-fixture')`)
  await db.execute(sql`insert into workspaces(id,org_id,name,slug) values (${workspaceId},${orgId},'Migration fixture','migration-fixture')`)
  await db.execute(sql`insert into end_users(id,org_id,workspace_id,external_id) values (${endUserId},${orgId},${workspaceId},'legacy-customer')`)
  await db.execute(sql`insert into connections(id,org_id,workspace_id,scope,external_id,display_name,integration_name,type,status,value,auth_method_key)
    values (${connectionId},${orgId},${workspaceId},'WORKSPACE','legacy-shared','Synthetic fixture','fixture-app','SECRET_TEXT','ACTIVE','{}'::jsonb,'api_key')`)
  await db.execute(sql`insert into workspace_integrations(id,workspace_id,integration_name,alias,connection_strategy,connection_id,auth_method_key)
    values (${aliasId},${workspaceId},'fixture-app','legacy_fixture','fixed',${connectionId},'api_key')`)
  for (const status of ['PENDING', 'CONNECTING', 'COMPLETED', 'FAILED']) await legacySession(crypto.randomUUID(), status)
  beforeConnect = await rows(sql`select to_jsonb(c) as value from connect_sessions c order by id`)
  await migrate(db, { migrationsFolder: folder })
  afterConnect = await rows(sql`select to_jsonb(c) - 'workspace_integration_strategy' - 'workspace_integration_connection_id' as value from connect_sessions c order by id`)
})
afterAll(async () => {
  await db?.$client.end()
  if (admin) {
    if (created) await admin.execute(sql.raw(`drop database "${name}" with (force)`))
    await admin.$client.end()
  }
  if (baselineFolder) await rm(baselineFolder, { recursive: true, force: true })
})

describe.skipIf(!db)('actual local product migration journal rehearsal', () => {
  it('bootstraps 0000–0042 and tracks only the two additive migrations, with a repeat no-op', async () => {
    expect(baselineLedger).toHaveLength(43)
    const expected = readMigrationFiles({ migrationsFolder: folder })
    const ledger = await rows(sql`select hash,created_at from drizzle.__drizzle_migrations order by created_at`)
    expect(ledger).toHaveLength(45)
    expect(ledger.slice(0, 43)).toEqual(baselineLedger)
    expect(ledger.slice(43).map(row => ({ hash: row.hash, at: Number(row.created_at) }))).toEqual(expected.slice(43).map(row => ({ hash: row.hash, at: row.folderMillis })))
    await migrate(db!, { migrationsFolder: folder })
    expect(await rows(sql`select hash,created_at from drizzle.__drizzle_migrations order by created_at`)).toEqual(ledger)
  })
  it('preserves populated pending, connecting, completed and failed sessions byte-for-byte', async () => {
    expect(beforeConnect).toHaveLength(4)
    expect(afterConnect).toEqual(beforeConnect)
    const markers = await rows(sql`select workspace_integration_strategy,workspace_integration_connection_id from connect_sessions`)
    expect(markers.every(row => row.workspace_integration_strategy === null && row.workspace_integration_connection_id === null)).toBe(true)
    expect((await rows(sql`select connection_id from workspace_integrations where id=${aliasId}`))[0].connection_id).toBe(connectionId)
  })
  it('keeps old-code inserts valid and new issuance snapshots nullable, typed and independent of target deletion', async () => {
    const id = crypto.randomUUID()
    await legacySession(id)
    expect((await rows(sql`select workspace_integration_strategy,workspace_integration_connection_id from connect_sessions where id=${id}`))[0]).toEqual({ workspace_integration_strategy: null, workspace_integration_connection_id: null })
    const columns = await rows(sql`select column_name,is_nullable,udt_name,column_default from information_schema.columns where table_schema='public' and table_name='connect_sessions' and column_name in ('workspace_integration_strategy','workspace_integration_connection_id') order by column_name`)
    expect(columns).toEqual([
      { column_name: 'workspace_integration_connection_id', is_nullable: 'YES', udt_name: 'uuid', column_default: null },
      { column_name: 'workspace_integration_strategy', is_nullable: 'YES', udt_name: 'connection_strategy', column_default: null },
    ])
    const historicalId = connectionId
    await db!.execute(sql`update connect_sessions set workspace_integration_strategy='fixed',workspace_integration_connection_id=${historicalId} where id=${id}`)
    await db!.execute(sql`update workspace_integrations set connection_id=null where id=${aliasId}`)
    await db!.execute(sql`delete from connections where id=${connectionId}`)
    expect((await rows(sql`select workspace_integration_connection_id from connect_sessions where id=${id}`))[0].workspace_integration_connection_id).toBe(historicalId)
    await expect(db!.execute(sql`update connect_sessions set workspace_integration_strategy='invalid' where id=${id}`)).rejects.toMatchObject({ cause: { code: '22P02' } })
    const foreignKeys = await rows(sql`select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='connect_sessions'::regclass and contype='f'`)
    expect(foreignKeys.every(row => !row.definition.includes('workspace_integration_connection_id'))).toBe(true)
  })
  it('creates the actual Skills checks, owner foreign keys and partial indexes', async () => {
    const checks = await rows(sql`select conname from pg_constraint where conrelid='skills'::regclass and contype='c' order by conname`)
    expect(checks.map(row => row.conname)).toEqual(['skills_markdown_size_check', 'skills_scope_owner_check', 'skills_tags_array_check', 'skills_version_check'])
    const indexes = await rows(sql`select indexname,indexdef from pg_indexes where schemaname='public' and tablename='skills'`)
    expect(indexes.map(row => row.indexname).sort()).toEqual(['skills_library_updated_idx', 'skills_personal_slug_idx', 'skills_pkey', 'skills_workspace_slug_idx'])
    expect(indexes.find(row => row.indexname === 'skills_personal_slug_idx').indexdef).toContain("WHERE (scope = 'end_user'::text)")
    expect(indexes.find(row => row.indexname === 'skills_workspace_slug_idx').indexdef).toContain("WHERE (scope = 'workspace'::text)")
    const foreignKeys = await rows(sql`select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='skills'::regclass and contype='f'`)
    expect(foreignKeys).toHaveLength(3)
    expect(foreignKeys.every(row => row.definition.includes('ON DELETE CASCADE'))).toBe(true)
  })
  it.each([
    ['personal without owner', { endUserId: null }], ['shared with owner', { scope: 'workspace' }], ['unknown scope', { scope: 'unknown' }],
    ['empty instructions', { markdown: '' }], ['oversized UTF-8 instructions', { markdown: 'é'.repeat(32769) }], ['invalid version', { version: 0 }], ['non-array tags', { tags: {} }],
  ])('enforces the actual migrated constraint for %s', async (_label, patch) => {
    await expect(insertSkill(patch as Record<string, unknown>)).rejects.toMatchObject({ cause: { code: '23514' } })
  })
  it('enforces the 64 KiB boundary, personal/shared slug partitions and owner foreign keys', async () => {
    await insertSkill({ markdown: 'é'.repeat(32768) })
    await expect(insertSkill()).rejects.toMatchObject({ cause: { code: '23505' } })
    await insertSkill({ scope: 'workspace', endUserId: null })
    await expect(insertSkill({ scope: 'workspace', endUserId: null })).rejects.toMatchObject({ cause: { code: '23505' } })
    for (const patch of [{ orgId: 'missing-fixture-org', slug: 'invalid-org' }, { workspaceId: crypto.randomUUID(), slug: 'invalid-workspace' }, { endUserId: crypto.randomUUID(), slug: 'invalid-owner' }]) {
      await expect(insertSkill(patch)).rejects.toMatchObject({ cause: { code: '23503' } })
    }
  })
  it('cascades only the removed personal owner and retains shared/other private skills', async () => {
    const owner = crypto.randomUUID()
    await db!.execute(sql`insert into end_users(id,org_id,workspace_id,external_id) values (${owner},${orgId},${workspaceId},'cascade-fixture')`)
    await insertSkill({ endUserId: owner, slug: 'cascade-owner' })
    await db!.execute(sql`delete from end_users where id=${owner}`)
    expect((await rows(sql`select scope,end_user_id from skills order by scope`))).toEqual([
      { scope: 'end_user', end_user_id: endUserId }, { scope: 'workspace', end_user_id: null },
    ])
  })
})
