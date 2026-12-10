import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureWorkspaceMcpServer } from '../../src/lib/mcp/workspace-server'
import { syncAllWorkspaceIntegrationsToServer } from '../../src/lib/workspace-sync'

vi.mock('../../src/lib/workspace-sync', () => ({ syncAllWorkspaceIntegrationsToServer: vi.fn() }))

const workspace = { id: 'workspace-1', orgId: 'org-1', name: 'Test', suspended: false, suspendedAt: null, suspendReason: null }

function database(servers: any[]) {
  const inserted: any[] = []
  const updated: any[] = []
  let selection = 0
  const db = {
    select: () => ({ from: () => ({ where: () => {
      const result = selection++ === 0 ? [workspace] : servers
      return { for: () => ({ limit: async () => result }), orderBy: async () => result }
    } }) }),
    insert: () => ({ values: (value: any) => ({ returning: async () => {
      inserted.push(value)
      return [{ ...value, id: 'new-server' }]
    } }) }),
    update: () => ({ set: (value: any) => ({ where: () => ({ returning: async () => {
      updated.push(value)
      return [{ ...servers[0], ...value }]
    } }) }) }),
  }
  return { db: db as any, inserted, updated }
}

describe('MCP Workspace default', () => {
  beforeEach(() => vi.clearAllMocks())

  it('creates a Tool Mode endpoint with OAuth and syncs its tools', async () => {
    const fixture = database([])
    const server = await ensureWorkspaceMcpServer(fixture.db, { orgId: workspace.orgId, workspaceId: workspace.id, createdBy: 'user-1' })
    expect(server).toMatchObject({ mode: 'TOOLS', authMode: 'oauth', isCanonical: true, endUserAccess: 'restricted', allowWorkspaceMembers: true, createdBy: 'user-1' })
    expect(server.settings).toMatchObject({ mcpApp: { enabled: true }, connector: { enabled: true } })
    expect(syncAllWorkspaceIntegrationsToServer).toHaveBeenCalledWith(fixture.db, workspace.id, 'new-server')
    expect(fixture.inserted).toHaveLength(1)
  })

  it('preserves an existing canonical Code Mode endpoint', async () => {
    const existing = { id: 'existing', mode: 'CODE', isCanonical: true }
    const fixture = database([existing])
    expect(await ensureWorkspaceMcpServer(fixture.db, { orgId: workspace.orgId, workspaceId: workspace.id })).toEqual(existing)
    expect(fixture.inserted).toHaveLength(0)
    expect(fixture.updated).toHaveLength(0)
    expect(syncAllWorkspaceIntegrationsToServer).not.toHaveBeenCalled()
  })

  it('adopts a legacy endpoint without changing its mode', async () => {
    const fixture = database([{ id: 'legacy', mode: 'CODE', isCanonical: false }])
    expect(await ensureWorkspaceMcpServer(fixture.db, { orgId: workspace.orgId, workspaceId: workspace.id })).toMatchObject({ id: 'legacy', mode: 'CODE', isCanonical: true })
    expect(fixture.updated).toEqual([{ isCanonical: true }])
    expect(fixture.inserted).toHaveLength(0)
  })
})
