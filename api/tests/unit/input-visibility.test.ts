import { describe, expect, it } from 'vitest'
import { resolveHiddenInputKeysForTools } from '../../src/lib/mcp/input-visibility'

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const orgId = '550e8400-e29b-41d4-a716-446655440099'

function makePartial(overrides: Record<string, unknown> = {}) {
  return {
    id: 'partial-id',
    orgId,
    workspaceId,
    workspaceIntegrationId: null,
    integrationName: 'slack',
    integrationAlias: 'alpha',
    actionName: null,
    triggerName: null,
    name: 'partial',
    description: null,
    values: { hidden: true },
    enforcedKeys: [],
    isDefault: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

function makeTool(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tool-id',
    mcpServerId: 'server-id',
    integrationName: 'slack',
    integrationAlias: 'alpha',
    actionName: 'send_message',
    toolType: 'ACTION',
    connectionId: null,
    sourceWorkspaceIntegrationId: null,
    inputDefaults: null,
    partialIds: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as any
}

function makeServer() {
  return { id: 'server-id', orgId, workspaceId } as any
}

function makeDb(selectResults: Array<unknown[] | Error>) {
  let selectCount = 0
  let transactionCount = 0
  const query: Record<string, any> = {}
  query.from = () => query
  query.where = () => query
  query.orderBy = () => query
  query.then = (resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) => {
    const result = selectResults[selectCount - 1]
    return result instanceof Error
      ? Promise.reject(result).then(resolve, reject)
      : Promise.resolve(result || []).then(resolve, reject)
  }

  const db = {
    select: () => {
      selectCount += 1
      return query
    },
    transaction: async (callback: (tx: unknown) => unknown) => {
      transactionCount += 1
      return callback(db)
    },
  } as any

  return {
    db,
    selectCount: () => selectCount,
    transactionCount: () => transactionCount,
  }
}

describe('MCP Code Mode input visibility', () => {
  it('loads defaults for many tools in one query and keeps exact alias/action winners', async () => {
    const defaults = [
      makePartial({ id: 'alpha-wide-new', values: { alphaWide: 'new' }, updatedAt: new Date('2026-03-01') }),
      makePartial({ id: 'alpha-wide-old', values: { alphaWideOld: true }, updatedAt: new Date('2026-02-01') }),
      makePartial({ id: 'alpha-send', actionName: 'send_message', values: { sendOnly: true } }),
      makePartial({ id: 'alpha-read', actionName: 'read_message', values: { readOnly: true } }),
      makePartial({ id: 'beta-wide', integrationAlias: 'beta', values: { betaWide: true } }),
      makePartial({ id: 'null-alias-wide', integrationAlias: null, values: { noAliasWide: true } }),
      makePartial({ id: 'trigger-only', triggerName: 'new_message', values: { triggerOnly: true } }),
      makePartial({ id: 'other-workspace', workspaceId: '550e8400-e29b-41d4-a716-446655440002', values: { foreignWorkspace: true } }),
      makePartial({ id: 'not-default', isDefault: false, values: { notDefault: true } }),
    ]
    const db = makeDb([defaults])
    const tools = [
      makeTool({ id: 'alpha-send-tool', actionName: 'send_message', inputDefaults: { from: 'bot' } }),
      makeTool({ id: 'alpha-read-tool', actionName: 'read_message' }),
      makeTool({ id: 'beta-send-tool', integrationAlias: 'beta', actionName: 'send_message' }),
      makeTool({ id: 'null-alias-tool', integrationAlias: '', actionName: 'send_message' }),
    ]

    const hidden = await resolveHiddenInputKeysForTools(db.db, makeServer(), tools)

    expect([...hidden.get('alpha\u0000send_message')!]).toEqual(['from', 'alphaWide', 'sendOnly'])
    expect([...hidden.get('alpha\u0000read_message')!]).toEqual(['alphaWide', 'readOnly'])
    expect([...hidden.get('beta\u0000send_message')!]).toEqual(['betaWide'])
    expect([...hidden.get('\u0000send_message')!]).toEqual(['noAliasWide'])
    expect(db.selectCount()).toBe(1)
    expect(db.transactionCount()).toBe(0)
  })

  it('keeps explicit partial references on the scoped validation path', async () => {
    const explicit = makePartial({
      id: '550e8400-e29b-41d4-a716-446655440010',
      name: 'explicit-name',
      actionName: 'send_message',
      values: { explicitKey: true },
      isDefault: false,
    })
    const db = makeDb([[explicit]])
    const tool = makeTool({ partialIds: ['550e8400-e29b-41d4-a716-446655440010'] })

    const hidden = await resolveHiddenInputKeysForTools(db.db, makeServer(), [tool])

    expect([...hidden.get('alpha\u0000send_message')!]).toEqual(['explicitKey'])
    expect(db.selectCount()).toBe(1)
  })

  it('falls back to isolated lookup when the batch query fails', async () => {
    const db = makeDb([new Error('db unavailable'), []])

    const hidden = await resolveHiddenInputKeysForTools(
      db.db,
      makeServer(),
      [makeTool({ inputDefaults: { defaultKey: true } })],
    )

    expect([...hidden.get('alpha\u0000send_message')!]).toEqual(['defaultKey'])
    expect(db.selectCount()).toBe(2)
    expect(db.transactionCount()).toBe(1)
  })
})
