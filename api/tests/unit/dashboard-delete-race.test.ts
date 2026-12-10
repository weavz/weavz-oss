import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import {
  clearDashboardRouteCache,
  loadDashboardResource,
  readDashboardRouteCache,
  setDashboardRouteCacheScope,
  writeDashboardRouteCache,
} from '../../../dashboard/src/lib/dashboard-route-cache'

// Exercise the actual route callbacks without a DOM or copies of their logic.
// Both callbacks close over this test's state setters, refs, and deferred API.
function routeCallback(file: string, name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(`../../../dashboard/src/routes/_dashboard/${file}.tsx`, import.meta.url), 'utf8')
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Expression | undefined
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) {
      callback = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing ${file} callback ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as () => unknown
}

describe('dashboard deletion during a background refresh', () => {
  it.each([
    { file: 'workspaces', resource: 'workspaces', result: 'workspaces', key: 'workspaces:index' },
    { file: 'connections', resource: 'connections', result: 'connections', key: 'connections:index' },
  ])('does not restore deleted records on $file', async ({ file, resource, result, key }) => {
    setDashboardRouteCacheScope('org-a')
    clearDashboardRouteCache()
    const records = [{ id: 'keep' }, { id: 'delete' }]
    let visibleRecords = records
    let loading = false
    let resolveBackground!: (data: unknown) => void
    const background = new Promise(resolve => { resolveBackground = resolve })
    const loadRequestId = { current: 0 }
    const resourcePath = `/api/v1/${resource}`
    const pendingRead = () => loadDashboardResource(resourcePath, () => background)
    const successfulDelete = vi.fn(async () => { clearDashboardRouteCache() })
    const updateRecords = (update: typeof records | ((previous: typeof records) => typeof records)) => {
      visibleRecords = typeof update === 'function' ? update(visibleRecords) : update
    }
    const api = {
      workspaces: { list: async () => ({ workspaces: [], total: 0 }), delete: successfulDelete },
      connections: { list: async () => ({ connections: [], total: 0 }), delete: successfulDelete },
      mcpServers: {
        list: async () => ({ servers: [], total: 0 }), delete: successfulDelete,
        get: async (id: string) => ({ server: { id }, tools: [] }),
      },
      integrations: { list: async () => ({ integrations: [] }) },
      triggers: { list: async () => ({ triggers: [] }) },
      workspaceIntegrations: { list: async () => ({ integrations: [], total: 0 }) },
      partials: { list: async () => ({ partials: [], total: 0 }) },
    }
    if (file === 'workspaces') api.workspaces.list = pendingRead as typeof api.workspaces.list
    if (file === 'connections') api.connections.list = pendingRead as typeof api.connections.list
    if (file === 'mcp-servers') api.mcpServers.list = pendingRead as typeof api.mcpServers.list
    const context = {
      api, deleteId: 'delete', loadRequestId, loadSummaries: vi.fn(async () => {}),
      setSummariesLoading: vi.fn(), setSummaryError: vi.fn(),
      workspaces: records, summaries: { keep: {}, delete: {} },
      readDashboardRouteCache, writeDashboardRouteCache,
      WORKSPACES_ROUTE_CACHE_KEY: key, CONNECTIONS_ROUTE_CACHE_KEY: key, MCP_SERVERS_ROUTE_CACHE_KEY: key,
      setLoading: (value: boolean) => { loading = value },
      setWorkspaces: file === 'workspaces' ? updateRecords : vi.fn(),
      setConnections: file === 'connections' ? updateRecords : vi.fn(),
      setServers: file === 'mcp-servers' ? updateRecords : vi.fn(),
      setSummaries: vi.fn(), setDeleting: vi.fn(), setDeleteId: vi.fn(), setLoadError: vi.fn(),
      setIntegrationList: vi.fn(), setTriggers: vi.fn(), setMcpServers: vi.fn(),
      setMcpTools: vi.fn(), setWorkspaceIntegrations: vi.fn(), setWorkspaceFilter: vi.fn(),
      countIntegrationsNeedingConnection: () => 0,
      notifyWorkspacesChanged: vi.fn(), toast: { success: vi.fn(), error: vi.fn() },
    }
    const load = routeCallback(file, 'load', context)
    const handleDelete = routeCallback(file, 'handleDelete', context)
    load()
    expect(loading).toBe(true)
    await handleDelete()
    expect(successfulDelete).toHaveBeenCalledWith('delete')
    expect(visibleRecords).toEqual([{ id: 'keep' }])
    expect(loading).toBe(false)

    resolveBackground({ [result]: records, total: 2 })
    // Drain the actual callbacks' Promise.all chains and their continuations.
    await new Promise(resolve => setImmediate(resolve))
    expect(visibleRecords).toEqual([{ id: 'keep' }])
    const snapshot = readDashboardRouteCache<Record<string, typeof records>>(key)
    expect(snapshot?.[result]?.some(item => item.id === 'delete') ?? false).toBe(false)
    expect(context.toast.error).not.toHaveBeenCalled()
  })
})
