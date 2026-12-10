import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDashboardRouteCache, readDashboardRouteCache, setDashboardRouteCacheScope, writeDashboardRouteCache } from '../../../dashboard/src/lib/dashboard-route-cache'

// Run the actual route callbacks, including request guards and their real cache.
function callback(file: string, name: string, context: Record<string, unknown>): (...args: any[]) => any {
  const source = readFileSync(new URL(`../../../dashboard/src/routes/_dashboard/${file}.tsx`, import.meta.url), 'utf8')
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let expression: ts.Expression | undefined
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) {
      expression = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!expression) throw new Error(`Missing ${file}:${name}`)
  const compiled = ts.transpileModule(`(${expression.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const flush = () => new Promise(resolve => setImmediate(resolve))
const sectionKeys = ['connections', 'catalog', 'users', 'mcp', 'triggers', 'inputs', 'approvals', 'rules', 'keys']

beforeEach(() => { setDashboardRouteCacheScope('fixture-user:fixture-org'); clearDashboardRouteCache() })

describe('workspace progressive loading', () => {
  it.each([2, 62])('shows %i primary workspaces while its single count request is pending or failed', async count => {
    const primary = deferred<any>(), summary = deferred<any>()
    const api = { workspaces: { list: vi.fn(() => primary.promise) }, orgs: { workspaceOverview: vi.fn(() => summary.promise) } }
    let visible: any[] = [], loading = true, summaryError = false
    const context: Record<string, any> = {
      api, loadRequestId: { current: 0 }, WORKSPACES_ROUTE_CACHE_KEY: 'workspaces:index', readDashboardRouteCache,
      setWorkspaces: (value: any[]) => { visible = value }, setSummaries: vi.fn(),
      setLoading: (value: boolean) => { loading = value }, setLoadError: vi.fn(),
      setSummariesLoading: vi.fn(), setSummaryError: (value: boolean) => { summaryError = value },
    }
    context.loadSummaries = callback('workspaces', 'loadSummaries', context)
    callback('workspaces', 'load', context)()
    const workspaces = Array.from({ length: count }, (_, index) => ({ id: `workspace-${index}` }))
    primary.resolve({ workspaces, total: count }); await flush()
    expect(visible).toEqual(workspaces)
    expect(loading).toBe(false)
    expect(api.workspaces.list).toHaveBeenCalledTimes(1)
    expect(api.orgs.workspaceOverview).toHaveBeenCalledTimes(1)
    summary.reject(new Error('counts unavailable')); await flush()
    expect(summaryError).toBe(true)
    expect(visible).toEqual(workspaces)
    expect(context.setLoadError).not.toHaveBeenCalledWith(true)
    api.orgs.workspaceOverview.mockResolvedValueOnce({ summaries: { 'workspace-0': { integrations: 3 } } })
    await context.loadSummaries(context.loadRequestId.current)
    expect(summaryError).toBe(false)
    expect(context.setSummaries).toHaveBeenCalledWith({ 'workspace-0': { integrations: 3 } })
    expect(api.workspaces.list).toHaveBeenCalledTimes(1)
  })

  it('restarts pending counts after deletion and ignores the previous count snapshot', async () => {
    const first = deferred<any>(), next = deferred<any>()
    const records = [{ id: 'workspace-a' }, { id: 'workspace-b' }]
    const api = {
      workspaces: { list: vi.fn(async () => ({ workspaces: records })), delete: vi.fn(async () => {}) },
      orgs: { workspaceOverview: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise) },
    }
    let visible = records, summaries: Record<string, unknown> = {}, pending = false
    const context: Record<string, any> = {
      api, workspaces: records, summaries: {}, deleteId: 'workspace-a', loadRequestId: { current: 0 },
      WORKSPACES_ROUTE_CACHE_KEY: 'workspaces:index', readDashboardRouteCache, writeDashboardRouteCache,
      setWorkspaces: (value: typeof records) => { visible = value },
      setSummaries: (value: Record<string, unknown>) => { summaries = value },
      setSummariesLoading: (value: boolean) => { pending = value }, setSummaryError: vi.fn(),
      setLoading: vi.fn(), setLoadError: vi.fn(), setDeleting: vi.fn(), setDeleteId: vi.fn(),
      notifyWorkspacesChanged: vi.fn(), toast: { success: vi.fn(), error: vi.fn() },
    }
    context.loadSummaries = callback('workspaces', 'loadSummaries', context)
    callback('workspaces', 'load', context)(); await flush()
    await callback('workspaces', 'handleDelete', context)()
    expect(visible).toEqual([{ id: 'workspace-b' }])
    expect(api.orgs.workspaceOverview).toHaveBeenCalledTimes(2)
    next.resolve({ summaries: { 'workspace-b': { integrations: 2 } } }); await flush()
    first.resolve({ summaries: { 'workspace-a': {}, 'workspace-b': { integrations: 99 } } }); await flush()
    expect(summaries).toEqual({ 'workspace-b': { integrations: 2 } })
    expect(pending).toBe(false)
  })

  function detailHarness(catalog: ReturnType<typeof deferred<any>>, users = Promise.resolve({ endUsers: [] })) {
    const api = {
      workspaces: { get: vi.fn(async () => ({ workspace: { id: 'workspace-a', name: 'Workspace A' } })) },
      workspaceIntegrations: { list: vi.fn(async () => ({ integrations: [{ id: 'alias-a', alias: 'my_mail' }] })) },
      integrations: { list: vi.fn(() => catalog.promise) }, connections: { list: vi.fn(async () => ({ connections: [] })) },
      endUsers: { list: vi.fn(() => users) }, mcpServers: { list: vi.fn(async () => ({ servers: [] })) },
      triggers: { list: vi.fn(async () => ({ triggers: [] })) }, partials: { list: vi.fn(async () => ({ partials: [] })) },
      approvals: { list: vi.fn(async () => ({ approvals: [] })) }, approvalPolicies: { list: vi.fn(async () => ({ policies: [] })) },
      apiKeys: { list: vi.fn(async () => ({ total: 0 })) },
    }
    let statuses: Record<string, string> = {}, loading = true, error: string | null = null
    const applySnapshot = vi.fn()
    const context: Record<string, any> = {
      api, workspaceId: 'workspace-a', sectionKeys, loadRequestId: { current: 0 }, snapshotRef: { current: null },
      displayedWorkspaceId: { current: 'workspace-a' }, workspaceDetailCacheKey: (id: string) => `workspaces:detail:${id}`,
      sectionStatuses: () => Object.fromEntries(sectionKeys.map(key => [key, 'loading'])),
      readDashboardRouteCache, writeDashboardRouteCache, applySnapshot,
      setAddIntegrationOpen: vi.fn(), setRefreshing: vi.fn(), setLoading: (value: boolean) => { loading = value },
      setLoadError: (value: string | null) => { error = value },
      setSectionStatus: (update: any) => { statuses = typeof update === 'function' ? update(statuses) : update },
      ApiError: class extends Error {},
    }
    context.loadSupporting = callback('workspaces_.$workspaceId', 'loadSupporting', context)
    return { api, context, applySnapshot, statuses: () => statuses, loading: () => loading, error: () => error }
  }

  it('reveals primary workspace before a slow catalog and retries only a failed supporting section', async () => {
    const catalog = deferred<any>(), h = detailHarness(catalog)
    callback('workspaces_.$workspaceId', 'load', h.context)(); await flush()
    expect(h.loading()).toBe(false)
    expect(h.context.snapshotRef.current.workspace.id).toBe('workspace-a')
    expect(h.context.snapshotRef.current.workspaceIntegrations[0].alias).toBe('my_mail')
    expect(h.statuses().catalog).toBe('loading')
    catalog.reject(new Error('catalog unavailable')); await flush()
    expect(h.statuses().catalog).toBe('error')
    expect(h.error()).toBeNull()
    expect(h.context.snapshotRef.current.workspace.id).toBe('workspace-a')
    h.api.integrations.list.mockResolvedValueOnce({ integrations: [{ name: 'recovered-app' }] })
    callback('workspaces_.$workspaceId', 'retrySupporting', { ...h.context, sectionStatus: h.statuses() })(); await flush()
    expect(h.statuses().catalog).toBe('ready')
    expect(h.context.snapshotRef.current.integrationList).toEqual([{ name: 'recovered-app' }])
    expect(h.api.workspaces.get).toHaveBeenCalledTimes(1)
    expect(h.api.workspaceIntegrations.list).toHaveBeenCalledTimes(1)
    expect(h.api.connections.list).toHaveBeenCalledTimes(1)
    expect(h.api.integrations.list).toHaveBeenCalledTimes(2)
  })

  it('ignores a previous workspace supporting response after the request scope changes', async () => {
    const catalog = deferred<any>(), lateUsers = deferred<any>(), h = detailHarness(catalog, lateUsers.promise)
    callback('workspaces_.$workspaceId', 'load', h.context)(); await flush()
    h.context.loadRequestId.current += 1
    const next = { workspace: { id: 'workspace-b' }, endUsers: [{ id: 'user-b' }] }
    h.context.snapshotRef.current = next
    h.applySnapshot.mockClear()
    catalog.resolve({ integrations: [{ name: 'old-app' }] }); lateUsers.resolve({ endUsers: [{ id: 'user-a' }] }); await flush()
    expect(h.context.snapshotRef.current).toBe(next)
    expect(h.applySnapshot).not.toHaveBeenCalled()
    expect(readDashboardRouteCache<any>('workspaces:detail:workspace-b')).toBeNull()
  })
})
