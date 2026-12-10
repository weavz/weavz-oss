import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { inputPartials } from '@weavz/core/db'
import type { Database, InputPartial, McpServer, McpServerTool } from '@weavz/core/db'
import { resolveHiddenInputKeysForTools, toolInputVisibilityKey } from '../../src/lib/mcp/input-visibility'
import { resolveDefaultPartials, resolveOperationPartials } from '../../src/lib/partials/resolve'

// This contract test opts into one disposable loopback database only. Each run
// owns a unique schema and drops it during teardown.
const source = process.env.WEAVZ_CODEMODE_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_template_fixture')) {
  throw new Error('A disposable local weavz_template_fixture database is required')
}

const schemaName = `codemode_visibility_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) {
  url.searchParams.set('options', `${url.searchParams.get('options') ?? ''} -c search_path=${schemaName}`.trim())
  url.searchParams.set('application_name', schemaName)
}
const db = url ? createCfDb(url.toString()) : null

const orgId = '11111111-1111-4111-8111-111111111111'
const otherOrgId = '22222222-2222-4222-8222-222222222222'
const workspaceId = '33333333-3333-4333-8333-333333333333'
const otherWorkspaceId = '44444444-4444-4444-8444-444444444444'
const fixedTime = new Date('2026-01-01T00:00:00.000Z')

type VisibilityDb = Database & { $client: { end: () => Promise<void> } }

function partial(
  id: string,
  name: string,
  values: Record<string, unknown>,
  overrides: Partial<InputPartial> = {},
): InputPartial {
  return {
    id,
    orgId,
    workspaceId,
    workspaceIntegrationId: null,
    integrationName: 'slack',
    integrationAlias: 'alpha',
    actionName: null,
    triggerName: null,
    name,
    description: null,
    values,
    enforcedKeys: [],
    isDefault: true,
    createdAt: fixedTime,
    updatedAt: fixedTime,
    ...overrides,
  }
}

function tool(
  id: string,
  actionName: string,
  integrationAlias: string | null,
  overrides: Partial<McpServerTool> = {},
): McpServerTool {
  return {
    id,
    mcpServerId: 'server-id',
    integrationName: 'slack',
    integrationAlias,
    actionName,
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: null,
    inputDefaults: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: fixedTime,
    updatedAt: fixedTime,
    ...overrides,
  } as McpServerTool
}

const server = { id: 'server-id', orgId, workspaceId } as McpServer

function countSelects(database: VisibilityDb): { db: Database; count: () => number } {
  let count = 0
  const wrapped = new Proxy(database, {
    get(target, property) {
      if (property === 'select') {
        return (...args: unknown[]) => {
          count += 1
          const select = Reflect.get(target, property, target) as (...values: unknown[]) => unknown
          return select.apply(target, args)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return { db: wrapped as Database, count: () => count }
}

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create schema "${schemaName}"`))
  await db.execute(sql.raw(`
    create table input_partials (
      id uuid primary key,
      org_id text not null,
      workspace_id uuid not null,
      workspace_integration_id uuid,
      integration_name text not null,
      integration_alias text,
      action_name text,
      trigger_name text,
      name text not null,
      description text,
      "values" jsonb not null,
      enforced_keys jsonb not null,
      is_default boolean not null,
      created_at timestamptz not null,
      updated_at timestamptz not null
    )
  `))
})

afterAll(async () => {
  await db?.$client.end()
  if (admin) {
    await admin.execute(sql.raw(`drop schema if exists "${schemaName}" cascade`))
    await admin.$client.end()
  }
})

describe.skipIf(!db)('Code Mode Saved Inputs visibility against PostgreSQL', () => {
  it('matches per-tool default resolution while batching scoped lookups and seeing updates next request', async () => {
    const rows = [
      partial('00000000-0000-4000-8000-000000000001', 'alpha-wide-tie-winner', { alphaWide: 'winner' }),
      partial('00000000-0000-4000-8000-000000000002', 'alpha-wide-tie-loser', { alphaWideLoser: true }),
      partial('00000000-0000-4000-8000-000000000010', 'alpha-send', { alphaSend: true }, { actionName: 'send_message' }),
      partial('00000000-0000-4000-8000-000000000011', 'alpha-read', { alphaRead: true }, { actionName: 'read_message' }),
      partial('00000000-0000-4000-8000-000000000020', 'beta-wide', { betaWide: true }, { integrationAlias: 'beta' }),
      partial('00000000-0000-4000-8000-000000000030', 'null-alias-wide', { nullAliasWide: true }, { integrationAlias: null }),
      partial('00000000-0000-4000-8000-000000000040', 'alpha-trigger', { triggerOnly: true }, { actionName: null, triggerName: 'new_message' }),
      partial('00000000-0000-4000-8000-000000000050', 'alpha-not-default', { notDefault: true }, { actionName: 'send_message', isDefault: false }),
      partial('00000000-0000-4000-8000-000000000060', 'foreign-workspace', { foreignWorkspace: true }, { workspaceId: otherWorkspaceId, orgId: otherOrgId }),
      partial('00000000-0000-4000-8000-000000000070', 'other-integration', { otherIntegration: true }, { integrationName: 'google-sheets' }),
      partial('00000000-0000-4000-8000-000000000080', 'wrong-org-explicit', { wrongOrgExplicit: true }, {
        id: '00000000-0000-4000-8000-000000000080',
        name: 'wrong-org-explicit',
        orgId: otherOrgId,
        workspaceId,
        integrationAlias: 'alpha',
        actionName: 'send_message',
        isDefault: false,
      }),
      partial('00000000-0000-4000-8000-000000000090', 'explicit-by-name', { explicitName: true }, {
        integrationAlias: 'explicit',
        actionName: 'send_message',
        isDefault: false,
      }),
      partial('00000000-0000-4000-8000-000000000091', 'explicit-by-id', { explicitId: true }, {
        integrationAlias: 'explicit',
        actionName: 'send_message',
        isDefault: false,
      }),
    ]
    await db!.insert(inputPartials).values(rows)

    const tools = [
      tool('alpha-send-tool', 'send_message', 'alpha', { inputDefaults: { toolDefault: true } }),
      tool('alpha-read-tool', 'read_message', 'alpha'),
      tool('beta-send-tool', 'send_message', 'beta'),
      tool('null-alias-tool', 'send_message', null),
      tool('empty-alias-tool', 'send_message', ''),
      tool('explicit-tool', 'send_message', 'explicit', {
        partialIds: ['explicit-by-name', '00000000-0000-4000-8000-000000000091'],
      }),
      tool('wrong-org-explicit-tool', 'write_message', 'gamma', {
        partialIds: ['00000000-0000-4000-8000-000000000080'],
      }),
    ]
    const defaultTools = tools.filter(target => !(target.partialIds as string[] | null)?.length)
    const explicitTools = tools.filter(target => (target.partialIds as string[] | null)?.length)
    const counted = countSelects(db as VisibilityDb)

    const hidden = await resolveHiddenInputKeysForTools(counted.db, server, defaultTools)
    expect(counted.count()).toBe(1) // All five default-backed tools share one SQL select.
    const directExplicit = await resolveOperationPartials(
      db!, orgId, workspaceId,
      explicitTools[0]!.partialIds as string[],
      explicitTools[0]!.integrationName, 'action', explicitTools[0]!.actionName, explicitTools[0]!.integrationAlias,
    )
    expect(directExplicit).toHaveLength(2)
    const hiddenExplicit = await resolveHiddenInputKeysForTools(db!, server, [explicitTools[0]!])
    const hiddenWrongOrg = await resolveHiddenInputKeysForTools(db!, server, [explicitTools[1]!])

    const expected = new Map<string, Set<string>>()
    for (const target of tools) {
      const refs = target.partialIds as string[] | null
      let partials: InputPartial[] = []
      try {
        partials = refs?.length
          ? await resolveOperationPartials(db!, orgId, workspaceId, refs, target.integrationName, 'action', target.actionName, target.integrationAlias)
          : await resolveDefaultPartials(db!, workspaceId, target.integrationName, 'action', target.actionName, target.integrationAlias)
      } catch {
        // Visibility lookup ignores invalid/deleted references per tool.
      }
      const keys = new Set(Object.keys((target.inputDefaults as Record<string, unknown>) || {}))
      for (const resolved of partials) {
        Object.keys((resolved.values as Record<string, unknown>) || {}).forEach(key => keys.add(key))
      }
      expected.set(toolInputVisibilityKey(target), keys)
    }

    for (const target of defaultTools) {
      expect(hidden.get(toolInputVisibilityKey(target))).toEqual(expected.get(toolInputVisibilityKey(target)))
    }
    expect(hiddenExplicit.get(toolInputVisibilityKey(explicitTools[0]!))).toEqual(expected.get(toolInputVisibilityKey(explicitTools[0]!)))
    expect(hiddenWrongOrg.get(toolInputVisibilityKey(explicitTools[1]!))).toEqual(expected.get(toolInputVisibilityKey(explicitTools[1]!)))

    expect(hidden.get(toolInputVisibilityKey(tools[0]!))).toEqual(new Set(['toolDefault', 'alphaWide', 'alphaSend']))
    expect(hidden.get(toolInputVisibilityKey(tools[3]!))).toEqual(new Set(['nullAliasWide']))
    expect(hidden.get(toolInputVisibilityKey(tools[4]!))).toEqual(new Set(['nullAliasWide']))

    expect(hiddenExplicit.get(toolInputVisibilityKey(tools[5]!))).toEqual(new Set(['explicitName', 'explicitId']))
    expect(hiddenWrongOrg.get(toolInputVisibilityKey(tools[6]!))).toEqual(new Set())

    await db!.update(inputPartials)
      .set({ values: { alphaWideUpdated: 'updated' }, updatedAt: new Date('2026-02-01T00:00:00.000Z') })
      .where(eq(inputPartials.id, rows[0]!.id))
    const nextRequest = await resolveHiddenInputKeysForTools(db!, server, tools.slice(0, 1))
    expect(nextRequest.get(toolInputVisibilityKey(tools[0]!))).toEqual(new Set(['toolDefault', 'alphaWideUpdated', 'alphaSend']))
  })
})
