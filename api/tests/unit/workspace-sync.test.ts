import { describe, expect, it } from 'vitest'
import { mcpServers, mcpServerTools } from '@weavz/core/db'
import { syncWorkspaceIntegrationToServers } from '../../src/lib/workspace-sync'

function createWorkspaceSyncDb(serverIds: string[]) {
  const insertedRows: Record<string, unknown>[] = []
  const deletedSources: unknown[] = []

  const chain = (result: unknown[] = []) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.values = (values: Record<string, unknown>[]) => {
      insertedRows.push(...values)
      return obj
    }
    obj.onConflictDoNothing = () => Promise.resolve([])
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === mcpServers ? serverIds.map(id => ({ id })) : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    delete: (table: unknown) => {
      const obj = chain([])
      obj.where = (condition: unknown) => {
        if (table === mcpServerTools) deletedSources.push(condition)
        return obj
      }
      return obj
    },
    insert: () => chain([]),
    update: () => chain([]),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
    insertedRows,
    deletedSources,
  } as any

  return db
}

describe('workspace integration MCP sync', () => {
  it.each([
    ['storage', 'workspace_storage', ['read_file', 'write_file', 'delete_file', 'list_files', 'get_download_url']],
    ['kv-store', 'workspace_kv', ['put', 'get', 'delete', 'add_to_list', 'remove_from_list']],
  ])('syncs %s workspace integrations into ordinary MCP tool rows', async (integrationName, alias, expectedActions) => {
    const db = createWorkspaceSyncDb(['server-a', 'server-b'])
    const workspaceIntegration = {
      id: `wi-${integrationName}`,
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      integrationName,
      alias,
      connectionStrategy: 'fixed',
      connectionId: null,
      displayName: null,
      enabledActions: null,
      sortOrder: 7,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any

    await syncWorkspaceIntegrationToServers(db, workspaceIntegration)

    expect(db.deletedSources).toHaveLength(2)
    expect(db.insertedRows).toHaveLength(expectedActions.length * 2)
    expect(db.insertedRows.map(row => row.actionName).sort()).toEqual([...expectedActions, ...expectedActions].sort())
    for (const row of db.insertedRows) {
      expect(row).toMatchObject({
        integrationName,
        integrationAlias: alias,
        toolType: 'ACTION',
        sourceWorkspaceIntegrationId: workspaceIntegration.id,
        connectionId: null,
        sortOrder: 7,
      })
      expect(['server-a', 'server-b']).toContain(row.mcpServerId)
    }
  })
})
