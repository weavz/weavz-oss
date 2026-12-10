import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import * as schema from '@weavz/core/db'
import { inputPartials, members, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime, createTestApp } from '../helpers'
import { resolveDefaultPartials } from '../../src/lib/partials/resolve'
import type { Auth } from '@weavz/core/auth'

const source = process.env.WEAVZ_PARTIALS_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_saved_inputs_fixture')) {
  throw new Error('A disposable local weavz_saved_inputs_fixture database is required')
}
const namespace = `partial_defaults_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null
const orgId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const workspaceIntegrationId = '33333333-3333-4333-8333-333333333333'
const otherWorkspaceIntegrationId = '44444444-4444-4444-8444-444444444444'
const authUserId = 'partial-default-owner'
const auth = { api: { getSession: async () => ({ session: { id: 'partial-default-session' }, user: { id: authUserId } }) } } as unknown as Auth
const csrf = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }

function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()'
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
        : type === 'boolean' ? ' default false' : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema)
    .filter(value => is(value, PgTable))
    .map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index input_partials_fixture_workspace_name on input_partials (workspace_id, name)'))

  const fixturePiece = createPiece({
    displayName: 'Saved input defaults fixture', auth: PieceAuth.None(), authors: [], logoUrl: '',
    actions: [createAction({
      name: 'put', displayName: 'Put', requireAuth: false,
      props: { key: Property.ShortText({ displayName: 'Key', required: true }), value: Property.Json({ displayName: 'Value', required: true }) },
      async run(context) { return { stored: true, key: context.propsValue.key } },
    }), createAction({
      name: 'remove', displayName: 'Remove', requireAuth: false,
      props: { key: Property.ShortText({ displayName: 'Key', required: true }) },
      async run(context) { return { removed: true, key: context.propsValue.key } },
    })],
    triggers: [],
  })
  registerEmbeddedIntegrations({ 'partial-default-fixture': fixturePiece })
  await db.insert(workspaces).values({ id: workspaceId, orgId, name: 'Saved input defaults fixture', slug: 'saved-input-defaults' })
  await db.insert(workspaceIntegrations).values({
    id: workspaceIntegrationId, workspaceId, integrationName: 'partial-default-fixture', alias: 'default_fixture',
    connectionStrategy: 'fixed', settings: {},
  })
  await db.insert(workspaceIntegrations).values({
    id: otherWorkspaceIntegrationId, workspaceId, integrationName: 'partial-default-fixture', alias: 'other_fixture',
    connectionStrategy: 'fixed', settings: {},
  })
  await db.insert(sessions).values({
    id: 'partial-default-session', userId: authUserId, activeOrganizationId: orgId,
    token: 'synthetic-session', expiresAt: new Date(Date.now() + 120_000),
  })
  await db.insert(members).values({ id: 'partial-default-membership', userId: authUserId, organizationId: orgId, role: 'owner' })
})

afterAll(async () => {
  await db?.$client.end()
  if (admin) {
    await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`))
    await admin.$client.end()
  }
})

beforeEach(async () => {
  await db?.execute(sql.raw('truncate input_partials'))
})

function app() {
  const runtime = createMockRuntime()
  runtime.db = db!
  return createTestApp(runtime, { auth })
}

function input(name: string, options: {
  isDefault?: boolean
  value?: string
  integrationAlias?: string
  actionName?: string
  workspaceIntegrationId?: string
} = {}) {
  const integrationAlias = options.integrationAlias ?? 'default_fixture'
  return {
    workspaceId,
    workspaceIntegrationId: options.workspaceIntegrationId ?? (integrationAlias === 'other_fixture' ? otherWorkspaceIntegrationId : workspaceIntegrationId),
    integrationName: 'partial-default-fixture',
    integrationAlias,
    actionName: options.actionName ?? 'put',
    name,
    values: { key: name, value: options.value ?? name },
    enforcedKeys: [],
    isDefault: options.isDefault ?? false,
  }
}

async function request(path: string, method: string, value?: unknown) {
  return app().request(path, {
    method,
    headers: csrf,
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  })
}

async function requestRaw(path: string, method: string, body?: string) {
  return app().request(path, {
    method,
    headers: csrf,
    ...(body === undefined ? {} : { body }),
  })
}

async function create(name: string, options: Parameters<typeof input>[1] = {}) {
  const response = await request('/api/v1/partials', 'POST', input(name, options))
  if (response.status !== 201) throw new Error(`Fixture create failed with ${response.status}`)
  return (await response.json() as any).partial
}

async function defaults() {
  return db!.select().from(inputPartials).where(sql`is_default = true`)
}

describe.skipIf(!db)('Saved input default selection transaction regressions', () => {
  it('preserves the current default when a duplicate-name default create fails', async () => {
    const current = await create('duplicate', { isDefault: true, value: 'current' })
    const failed = await request('/api/v1/partials', 'POST', input('duplicate', { isDefault: true, value: 'replacement' }))
    expect(failed.status).toBe(409)
    expect(await defaults()).toMatchObject([{ id: current.id, isDefault: true, values: { key: 'duplicate', value: 'current' } }])
  })

  it('preserves sibling defaults when a duplicate-name PATCH fails', async () => {
    const current = await create('current-default', { isDefault: true })
    const collision = await create('collision')
    const failed = await request(`/api/v1/partials/${collision.id}`, 'PATCH', { name: 'current-default', isDefault: true })
    expect(failed.status).toBe(409)
    expect(await defaults()).toMatchObject([{ id: current.id, isDefault: true }])
    expect((await db!.select().from(inputPartials).where(sql`id = ${collision.id}`))[0].isDefault).toBe(false)
  })

  it('serializes concurrent default endpoint changes so exactly one remains selected', async () => {
    const rows = await Promise.all(Array.from({ length: 8 }, (_, index) => create(`endpoint-${index}`)))
    const results = await Promise.all(rows.map(row => request(`/api/v1/partials/${row.id}/set-default`, 'POST', { isDefault: true })))
    expect(results.map(result => result.status)).toEqual(Array(8).fill(200))
    expect(await defaults()).toHaveLength(1)
  })

  it.each([
    ['missing isDefault', JSON.stringify({})],
    ['string isDefault', JSON.stringify({ isDefault: 'true' })],
    ['null isDefault', JSON.stringify({ isDefault: null })],
    ['number isDefault', JSON.stringify({ isDefault: 1 })],
    ['array body', JSON.stringify([])],
    ['null body', JSON.stringify(null)],
    ['empty body', undefined],
    ['malformed JSON', '{'],
  ])('rejects invalid set-default input (%s) without changing defaults', async (_label, body) => {
    const current = await create('validation-current', { isDefault: true })
    const target = await create('validation-target')

    const response = await requestRaw(`/api/v1/partials/${target.id}/set-default`, 'POST', body)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(await defaults()).toMatchObject([{ id: current.id, isDefault: true }])
    expect((await db!.select().from(inputPartials).where(sql`id = ${target.id}`))[0].isDefault).toBe(false)
  })

  it('serializes concurrent default creates and updates', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      request('/api/v1/partials', 'POST', input(`create-${index}`, { isDefault: true }))))
    expect(created.map(result => result.status)).toEqual(Array(8).fill(201))
    expect(await defaults()).toHaveLength(1)

    await db!.execute(sql.raw('update input_partials set is_default = false'))
    const rows = await Promise.all(Array.from({ length: 8 }, (_, index) => create(`patch-${index}`)))
    const updated = await Promise.all(rows.map(row => request(`/api/v1/partials/${row.id}`, 'PATCH', { isDefault: true })))
    expect(updated.map(result => result.status)).toEqual(Array(8).fill(200))
    expect(await defaults()).toHaveLength(1)
  })

  it('changes defaults only within the matching alias and action scope', async () => {
    await create('primary-current', { isDefault: true })
    const primaryNext = await create('primary-next')
    const aliasDefault = await create('alias-default', { isDefault: true, integrationAlias: 'other_fixture' })
    const operationDefault = await create('operation-default', { isDefault: true, actionName: 'remove' })

    const selected = await request(`/api/v1/partials/${primaryNext.id}/set-default`, 'POST', { isDefault: true })
    expect(selected.status).toBe(200)
    const selectedDefaults = await defaults()
    expect(selectedDefaults).toHaveLength(3)
    expect(selectedDefaults).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: primaryNext.id, integrationAlias: 'default_fixture', actionName: 'put', isDefault: true }),
      expect.objectContaining({ id: aliasDefault.id, integrationAlias: 'other_fixture', actionName: 'put', isDefault: true }),
      expect.objectContaining({ id: operationDefault.id, integrationAlias: 'default_fixture', actionName: 'remove', isDefault: true }),
    ]))
  })

  it('resolves historical duplicate defaults to the most recently changed row', async () => {
    const olderDate = new Date('2026-01-01T00:00:00.000Z')
    const newerDate = new Date('2026-02-01T00:00:00.000Z')
    await db!.insert(inputPartials).values([
      { ...input('legacy-older'), orgId, workspaceIntegrationId, integrationAlias: 'default_fixture', isDefault: true, createdAt: olderDate, updatedAt: olderDate },
      { ...input('legacy-newer'), orgId, workspaceIntegrationId, integrationAlias: 'default_fixture', isDefault: true, createdAt: olderDate, updatedAt: newerDate },
    ])
    const selected = await resolveDefaultPartials(db!, workspaceId, 'partial-default-fixture', 'action', 'put', 'default_fixture')
    expect(selected.map(row => row.name)).toEqual(['legacy-newer'])
  })
})
