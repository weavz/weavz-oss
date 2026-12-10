import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearDashboardRouteCache,
  isDashboardResourcePath,
  loadDashboardResource,
  readDashboardRouteCache,
  setDashboardRouteCacheScope,
  writeDashboardRouteCache,
} from '../../../dashboard/src/lib/dashboard-route-cache'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

describe('dashboard resource reads', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-13T00:00:00Z'))
    setDashboardRouteCacheScope('org-a')
    clearDashboardRouteCache()
  })
  afterEach(() => vi.useRealTimers())

  it('coalesces concurrent reads and reuses the result across routes', async () => {
    const response = deferred<{ workspaces: string[] }>()
    const load = vi.fn(() => response.promise)
    const requests = Array.from({ length: 20 }, () => loadDashboardResource('/api/v1/workspaces', load))
    expect(load).toHaveBeenCalledTimes(1)
    response.resolve({ workspaces: ['workspace-a'] })
    await Promise.all(requests)
    expect(await loadDashboardResource('/api/v1/workspaces', load)).toEqual({ workspaces: ['workspace-a'] })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reduces shared resource loads across overview, workspaces, connections, and MCP pages', async () => {
    const load = vi.fn(async () => ({}))
    const read = (paths: string[]) => Promise.all(paths.map(path => loadDashboardResource(path, load)))
    const integrations = ['a', 'b'].map(id => `/api/v1/workspaces/${id}/integrations`)
    const partials = ['a', 'b'].map(id => `/api/v1/partials?workspaceId=${id}`)
    const servers = ['a', 'b', 'c'].map(id => `/api/v1/mcp/servers/${id}`)
    const shared = ['connections', 'workspaces', 'mcp/servers', 'triggers', 'integrations'].map(name => `/api/v1/${name}`)
    await read([...shared.slice(0, 4), '/api/v1/integrations?summary=true', '/api/v1/api-keys', '/api/v1/approval-policies', '/api/v1/activity?limit=8', '/api/v1/billing/usage'])
    await read(integrations)
    await read([...shared.slice(0, 4), ...integrations, ...partials])
    await read([...shared, ...integrations, ...servers])
    await read(['/api/v1/mcp/servers', '/api/v1/integrations', '/api/v1/workspaces', ...integrations, ...servers])
    // The same page reads previously made 37 requests for 2 workspaces/3 servers.
    expect(load).toHaveBeenCalledTimes(17)
  })

  it('revalidates resources after 30 seconds while preserving the existing snapshot TTL', async () => {
    const load = vi.fn(async () => ({ total: 1 }))
    writeDashboardRouteCache('workspaces:index', { total: 1 })
    await loadDashboardResource('/api/v1/workspaces', load)
    vi.advanceTimersByTime(29_999)
    await loadDashboardResource('/api/v1/workspaces', load)
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    await loadDashboardResource('/api/v1/workspaces', load)
    expect(load).toHaveBeenCalledTimes(2)
    expect(readDashboardRouteCache('workspaces:index')).toEqual({ total: 1 })
    vi.advanceTimersByTime(270_001)
    expect(readDashboardRouteCache('workspaces:index')).toBeNull()
  })

  it('does not cache failed reads', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('temporarily unavailable')).mockResolvedValue({ total: 0 })
    await expect(loadDashboardResource('/api/v1/connections', load)).rejects.toThrow('temporarily unavailable')
    expect(await loadDashboardResource('/api/v1/connections', load)).toEqual({ total: 0 })
    expect(await loadDashboardResource('/api/v1/connections', load)).toEqual({ total: 0 })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('keeps static integration metadata for five minutes, separate from the summary shape', async () => {
    const load = vi.fn(async () => ({}))
    await loadDashboardResource('/api/v1/integrations', load)
    await loadDashboardResource('/api/v1/integrations?summary=true', load)
    vi.advanceTimersByTime(30_000)
    await loadDashboardResource('/api/v1/integrations', load)
    await loadDashboardResource('/api/v1/integrations?summary=true', load)
    expect(load).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(270_000)
    await loadDashboardResource('/api/v1/integrations', load)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does not reuse resources before the active organization is known', async () => {
    setDashboardRouteCacheScope(null)
    const load = vi.fn(async () => ({ total: 1 }))
    await loadDashboardResource('/api/v1/workspaces', load)
    await loadDashboardResource('/api/v1/workspaces', load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('clears both resource and page snapshots when changing organizations', async () => {
    const load = vi.fn().mockResolvedValueOnce({ org: 'a' }).mockResolvedValueOnce({ org: 'b' })
    await loadDashboardResource('/api/v1/workspaces', load)
    writeDashboardRouteCache('workspaces:index', { org: 'a' })
    setDashboardRouteCacheScope('org-b')
    expect(readDashboardRouteCache('workspaces:index')).toBeNull()
    expect(await loadDashboardResource('/api/v1/workspaces', load)).toEqual({ org: 'b' })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('never lets an old organization response populate the new organization cache', async () => {
    const oldResponse = deferred<{ org: string }>()
    const oldRead = loadDashboardResource('/api/v1/workspaces', () => oldResponse.promise)
    setDashboardRouteCacheScope('org-b')
    oldResponse.resolve({ org: 'a' })
    await oldRead
    const newLoad = vi.fn(async () => ({ org: 'b' }))
    expect(await loadDashboardResource('/api/v1/workspaces', newLoad)).toEqual({ org: 'b' })
    expect(newLoad).toHaveBeenCalledTimes(1)
  })

  it('invalidates completed reads after a mutation', async () => {
    const load = vi.fn().mockResolvedValueOnce({ total: 1 }).mockResolvedValueOnce({ total: 2 })
    await loadDashboardResource('/api/v1/workspaces', load)
    writeDashboardRouteCache('workspaces:index', { total: 1 })
    clearDashboardRouteCache()
    expect(readDashboardRouteCache('workspaces:index')).toBeNull()
    expect(await loadDashboardResource('/api/v1/workspaces', load)).toEqual({ total: 2 })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not let a read started before a mutation repopulate or remove the newer pending read', async () => {
    const oldResponse = deferred<{ total: number }>()
    const newResponse = deferred<{ total: number }>()
    const oldRead = loadDashboardResource('/api/v1/workspaces', () => oldResponse.promise)
    clearDashboardRouteCache()
    const newLoad = vi.fn(() => newResponse.promise)
    const newRead = loadDashboardResource('/api/v1/workspaces', newLoad)
    oldResponse.resolve({ total: 1 })
    await oldRead
    const duplicate = loadDashboardResource('/api/v1/workspaces', newLoad)
    expect(newLoad).toHaveBeenCalledTimes(1)
    newResponse.resolve({ total: 2 })
    expect(await newRead).toEqual({ total: 2 })
    expect(await duplicate).toEqual({ total: 2 })
    expect(await loadDashboardResource('/api/v1/workspaces', newLoad)).toEqual({ total: 2 })
  })

  it('keeps workspace and query variants separate', async () => {
    const load = vi.fn(async () => ({}))
    await Promise.all([
      loadDashboardResource('/api/v1/workspaces/a/integrations', load),
      loadDashboardResource('/api/v1/workspaces/b/integrations', load),
      loadDashboardResource('/api/v1/triggers?workspaceId=a', load),
      loadDashboardResource('/api/v1/triggers?workspaceId=b', load),
    ])
    expect(load).toHaveBeenCalledTimes(4)
  })

  it.each([
    '/api/v1/auth/me', '/api/v1/auth/providers', '/api/v1/api-keys',
    '/api/v1/connect/sessions/token', '/api/v1/connections/credentials',
    '/api/v1/mcp/servers/a/access-tokens', '/api/v1/approvals',
    '/api/v1/billing/usage', '/api/v1/activity', '/api/internal/admin/overview',
  ])('always fetches sensitive, live, or unrecognized endpoint %s', async (path) => {
    expect(isDashboardResourcePath(path)).toBe(false)
    const load = vi.fn(async () => ({}))
    await loadDashboardResource(path, load)
    await loadDashboardResource(path, load)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
