import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getTableColumns, getTableName, inArray, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import * as schema from '@weavz/core/db'
import { approvalPolicies, endUsers, inputPartials, mcpServerTools, mcpServers, members, organizations, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import type { Auth } from '@weavz/core/auth'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime, createTestApp } from '../helpers'
import { getSetupTemplate } from '../../src/lib/templates/definitions'

// This suite opts into a disposable loopback database with a dedicated name.
// The schema is unique per run and dropped afterward; no provider action runs.
const source = process.env.WEAVZ_TEMPLATE_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_template_fixture')) {
  throw new Error('A disposable local weavz_template_fixture database is required')
}
const namespace = `template_apply_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${namespace}`.trim())
const db = url ? createCfDb(url.toString()) : null

const orgId = '11111111-1111-4111-8111-111111111111'
const otherOrgId = '22222222-2222-4222-8222-222222222222'
const userId = 'template-apply-owner'
const otherWorkspaceId = '33333333-3333-4333-8333-333333333333'
const auth = {
  api: {
    getSession: async () => ({
      session: { id: 'template-apply-session', activeOrganizationId: orgId },
      user: { id: userId, name: 'Template Owner' },
    }),
  },
} as unknown as Auth

function ddl(table: any) {
  return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column: any) => {
    const type = column.enumValues ? 'text' : column.baseColumn?.enumValues ? 'text[]' : column.getSQLType()
    const fallback = column.name === 'id' && type === 'uuid' ? ' default gen_random_uuid()'
      : ['created_at', 'updated_at', 'last_active_at', 'last_used_at'].includes(column.name) ? ' default now()'
        : type === 'boolean' ? ' default false'
          : type === 'integer' ? ' default 0' : ''
    return `"${column.name}" ${type}${fallback}`
  }).join(', ')})`
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${namespace}"`))
  const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
  for (const table of tables) await db.execute(sql.raw(ddl(table)))
  await db.execute(sql.raw('create unique index template_fixture_org_slug on organizations(slug)'))
  await db.execute(sql.raw('create unique index template_fixture_workspace_alias on workspace_integrations(workspace_id,alias)'))
  await db.execute(sql.raw('create unique index template_fixture_end_user_identity on end_users(org_id,workspace_id,auth_user_id)'))
  await db.execute(sql.raw('create unique index template_fixture_end_user_external on end_users(org_id,workspace_id,external_id)'))
  await db.execute(sql.raw('create unique index template_fixture_mcp_tool on mcp_server_tools(mcp_server_id,integration_alias,action_name)'))
})

afterAll(async () => {
  await db?.$client.end()
  if (admin) {
    await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`))
    await admin.$client.end()
  }
})

beforeEach(async () => {
  if (!db) return
  const tables = [...new Map(Object.values(schema).filter(value => is(value, PgTable)).map(table => [getTableName(table as any), table])).values()]
  await db.execute(sql.raw(`truncate ${tables.map(table => `"${getTableName(table as any)}"`).join(', ')}`))
  await db.insert(organizations).values([
    { id: orgId, name: 'Template fixture', slug: 'template-fixture' },
    { id: otherOrgId, name: 'Other tenant', slug: 'other-tenant' },
  ])
  await db.insert(schema.users).values({ id: userId, name: 'Template Owner', email: 'template-owner@example.test' })
  await db.insert(sessions).values({
    id: 'template-apply-session', userId, token: 'template-fixture-session',
    expiresAt: new Date(Date.now() + 60_000), activeOrganizationId: orgId,
  })
  await db.insert(members).values({ id: 'template-apply-membership', userId, organizationId: orgId, role: 'owner' })
  await db.insert(workspaces).values({ id: otherWorkspaceId, orgId: otherOrgId, name: 'Other tenant workspace', slug: 'other-tenant-workspace' })
})

async function apply(createMcpServer: boolean) {
  const runtime = createMockRuntime()
  runtime.db = db!
  const app = createTestApp(runtime, { auth })
  return app.request('/api/v1/setup/templates/human-gates-demo-desk/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ workspaceName: `MCP ${createMcpServer ? 'enabled' : 'disabled'}`, createMcpServer, attachCreatorEndUser: createMcpServer }),
  })
}

describe.skipIf(!db)('Template apply MCP Workspace through HTTP and PostgreSQL', () => {
  it.each([false, true])('creates tenant-scoped integrations and an endpoint even when the legacy toggle is %s', async createMcpServer => {
    const template = getSetupTemplate('human-gates-demo-desk')!
    expect(template.approvalPolicies?.length).toBeGreaterThan(0)

    const response = await apply(createMcpServer)
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201)
    const result = await response.json() as any
    const workspaceId = result.workspace.id as string
    expect(result.workspace.orgId).toBe(orgId)

    const integrations = await db!.select().from(workspaceIntegrations)
      .where(sql`${workspaceIntegrations.workspaceId} = ${workspaceId}`)
    expect(integrations.map(row => row.alias).sort()).toEqual(template.integrations.map(row => row.alias).sort())
    expect(integrations.every(row => row.connectionStrategy === 'per_user')).toBe(true)

    const createdEndUsers = await db!.select().from(endUsers)
      .where(sql`${endUsers.workspaceId} = ${workspaceId}`)
    const createdServers = await db!.select().from(mcpServers)
      .where(sql`${mcpServers.workspaceId} = ${workspaceId}`)
    const createdTools = integrations.length
      ? await db!.select().from(mcpServerTools).where(inArray(mcpServerTools.sourceWorkspaceIntegrationId, integrations.map(row => row.id)))
      : []

    expect(result.mcpServer).toMatchObject({ orgId, workspaceId, mode: 'CODE', endUserAccess: 'restricted', endUserId: null })
    expect(createdServers).toHaveLength(1)
    expect(createdServers[0]).toMatchObject({ isCanonical: true, allowWorkspaceMembers: true, endUserId: null })
    expect(createdTools.length).toBeGreaterThan(0)
    expect(Number(result.toolCount)).toBe(createdTools.length)
    expect(new Set(createdTools.map(row => row.integrationAlias))).toEqual(new Set(template.integrations.map(row => row.alias)))
    expect(createdEndUsers).toHaveLength(createMcpServer ? 1 : 0)
    if (createMcpServer) expect(result.creatorEndUser).toMatchObject({ workspaceId, type: 'member', metadata: { source: 'setup_template', templateId: template.id } })
    else expect(result.creatorEndUser).toBeNull()

    expect(await db!.select().from(approvalPolicies).where(sql`${approvalPolicies.workspaceId} = ${workspaceId}`)).toHaveLength(0)
    expect(await db!.select().from(inputPartials).where(sql`${inputPartials.workspaceId} = ${workspaceId}`)).toHaveLength(0)
    const foreignWorkspaces = await db!.select().from(workspaces).where(sql`${workspaces.orgId} = ${otherOrgId}`)
    expect(foreignWorkspaces).toHaveLength(1)
    expect(foreignWorkspaces[0]).toMatchObject({ id: otherWorkspaceId, name: 'Other tenant workspace' })
    expect(await db!.select().from(workspaceIntegrations).where(sql`${workspaceIntegrations.workspaceId} = ${otherWorkspaceId}`)).toHaveLength(0)
    expect(await db!.select().from(mcpServers).where(sql`${mcpServers.orgId} = ${otherOrgId}`)).toHaveLength(0)
  })
})
