import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  endUsers,
  mcpConnectorProfiles,
  mcpServers,
  organizations,
} from '@weavz/core/db'
import { createMockCache } from '../helpers'
import * as sandboxClients from '../../src/lib/sandbox/clients'
import * as sandboxPool from '../../src/lib/sandbox/code-mode-pool'
import { applySetupTemplate } from '../../src/lib/templates/apply'
import { ensureMcpConnectorProfile } from '../../src/lib/mcp/connector-profile'

vi.mock('../../src/lib/templates/apply', () => ({
  applySetupTemplate: vi.fn(),
}))

const applySetupTemplateMock = vi.mocked(applySetupTemplate)

function createConnectorProfileDb(shared = false) {
  const workspace = {
    id: '550e8400-e29b-41d4-a716-446655442001',
    orgId: 'org_connector',
    name: 'Weavz Agent Workspace',
    slug: 'weavz-agent-workspace-abcd',
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  const server = {
    id: '550e8400-e29b-41d4-a716-446655442002',
    orgId: 'org_connector',
    workspaceId: workspace.id,
    endUserId: shared ? null : '550e8400-e29b-41d4-a716-446655442003',
    name: 'Weavz Agent MCP',
    mode: 'CODE',
    authMode: 'oauth',
    settings: { connector: { enabled: true, provider: 'claude' } },
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  const endUser = {
    id: '550e8400-e29b-41d4-a716-446655442003',
    orgId: 'org_connector',
    workspaceId: workspace.id,
    externalId: 'connector:claude:user-1',
    authUserId: 'user-1',
    displayName: 'Person',
    email: 'person@example.com',
  }
  const profile = {
    id: '550e8400-e29b-41d4-a716-446655442004',
    provider: 'claude',
    authUserId: 'user-1',
    orgId: 'org_connector',
    workspaceId: workspace.id,
    endUserId: endUser.id,
    mcpServerId: server.id,
    resource: 'https://platform.weavz.test/mcp/weavz',
    metadata: { source: 'oauth_authorize', templateId: 'weavz-agent-starter' },
  }

  const insertValues: Array<{ table: unknown; value: unknown }> = []
  const updateValues: Array<{ table: unknown; value: unknown }> = []
  const selectResults = [
    [],
    [],
    [workspace],
  ]
  let selectIndex = 0

  const selectChain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.innerJoin = () => obj
    obj.where = () => obj
    obj.orderBy = () => obj
    obj.limit = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const writeChain = (table: unknown) => {
    const obj: Record<string, any> = {}
    obj.values = (value: unknown) => {
      insertValues.push({ table, value })
      return obj
    }
    obj.set = (value: unknown) => {
      updateValues.push({ table, value })
      return obj
    }
    obj.where = () => obj
    obj.returning = () => {
      if (table === endUsers) return Promise.resolve([endUser])
      if (table === mcpServers) return Promise.resolve([server])
      if (table === mcpConnectorProfiles) return Promise.resolve([profile])
      return Promise.resolve([])
    }
    obj.then = (resolve: any, reject: any) => Promise.resolve([]).then(resolve, reject)
    return obj
  }

  const db = {
    select: () => selectChain(selectResults[selectIndex++] ?? []),
    insert: (table: unknown) => writeChain(table),
    update: (table: unknown) => writeChain(table),
    delete: (table: unknown) => writeChain(table),
    execute: () => Promise.resolve([]),
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return {
    db,
    endUser,
    insertValues,
    profile,
    server,
    updateValues,
    workspace,
  }
}

describe('MCP connector profile provisioning', () => {
  beforeEach(() => {
    applySetupTemplateMock.mockReset()
  })

  it('creates the starter connector workspace with the Weavz Agent Workspace name', async () => {
    const fixture = createConnectorProfileDb()
    applySetupTemplateMock.mockResolvedValue({
      workspace: fixture.workspace,
      mcpServer: fixture.server,
    } as any)

    const bundle = await ensureMcpConnectorProfile({
      db: fixture.db,
      cache: createMockCache(),
      config: {
        encryptionKey: '12345678901234567890123456789012',
        publicUrl: 'https://platform.weavz.test',
        betterAuthSecret: '',
        betterAuthUrl: '',
      },
    } as any, {
      provider: 'claude',
      authUserId: 'user-1',
      userEmail: 'person@example.com',
      userName: 'Person',
      sessionId: 'session-1',
    })

    expect(applySetupTemplateMock).toHaveBeenCalledWith(expect.objectContaining({
      workspaceName: 'Weavz Agent Workspace',
      workspaceSlug: expect.stringMatching(/^weavz-agent-workspace-[0-9a-f]{4}$/),
      mcpServerName: 'Weavz Agent MCP',
      createMcpServer: true,
    }))
    expect(fixture.insertValues.find(entry => entry.table === organizations)?.value).toMatchObject({
      name: "Person's Agent Workspace",
    })
    expect(bundle.workspace.name).toBe('Weavz Agent Workspace')
    expect(bundle.server.settings).toMatchObject({
      connector: { enabled: true, provider: 'claude' },
    })
  })
  it('prewarms the authenticated person’s pool without binding the shared endpoint to them', async () => {
    const fixture = createConnectorProfileDb(true)
    applySetupTemplateMock.mockResolvedValue({ workspace: fixture.workspace, mcpServer: fixture.server } as any)
    const create = vi.spyOn(sandboxClients, 'createCodeModeSandboxClient').mockReturnValue({} as any)
    const replenish = vi.spyOn(sandboxPool, 'replenishCodeModeSandboxPool').mockResolvedValue(undefined)
    try {
      const runtime = { db: fixture.db, cache: createMockCache(), config: { encryptionKey: '12345678901234567890123456789012', publicUrl: 'https://platform.weavz.test', betterAuthSecret: '', betterAuthUrl: '' } } as any
      const bundle = await ensureMcpConnectorProfile(runtime, { provider: 'claude', authUserId: 'user-1', userName: 'Person', userEmail: 'person@example.com' })
      expect(bundle.server.endUserId).toBeNull()
      expect(replenish).toHaveBeenCalledWith(expect.anything(), runtime, expect.objectContaining({ id: fixture.server.id, endUserId: fixture.endUser.id }))
    } finally { create.mockRestore(); replenish.mockRestore() }
  })

})
