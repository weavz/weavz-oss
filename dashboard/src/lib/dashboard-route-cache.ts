type DashboardRouteCacheEntry<T> = {
  data: T
  updatedAt: number
}

const DEFAULT_TTL_MS = 5 * 60 * 1000
const RESOURCE_TTL_MS = 30_000
const CATALOG_TTL_MS = 5 * 60 * 1000
const MAX_RESOURCE_ENTRIES = 256
const cache = new Map<string, DashboardRouteCacheEntry<unknown>>()
const resources = new Map<string, DashboardRouteCacheEntry<unknown>>()
const pendingResources = new Map<string, Promise<unknown>>()
let currentScope = 'anonymous'
let revision = 0

function scopedKey(key: string) {
  return `${currentScope}:${key}`
}

export function setDashboardRouteCacheScope(scope: string | null | undefined) {
  const nextScope = scope || 'anonymous'
  if (nextScope !== currentScope) {
    currentScope = nextScope
    clearDashboardRouteCache()
  }
}

export function clearDashboardRouteCache() {
  revision += 1
  cache.clear()
  resources.clear()
  pendingResources.clear()
}

export function readDashboardRouteCache<T>(key: string, ttlMs = DEFAULT_TTL_MS): T | null {
  const entry = cache.get(scopedKey(key)) as DashboardRouteCacheEntry<T> | undefined
  if (!entry) return null
  if (Date.now() - entry.updatedAt > ttlMs) {
    cache.delete(scopedKey(key))
    return null
  }
  return entry.data
}

export function writeDashboardRouteCache<T>(key: string, data: T) {
  cache.set(scopedKey(key), { data, updatedAt: Date.now() })
}

// Only reusable dashboard resource reads belong here. Auth, credentials,
// connect/polling, approvals, billing, and live activity always go to the server.
export function isDashboardResourcePath(path: string) {
  return /^\/api\/v1\/(?:workspaces(?:\/[^/?]+(?:\/integrations)?)?|connections|mcp\/servers(?:\/[^/?]+)?|triggers|integrations|partials|setup\/templates)(?:\?[^#]*)?$/.test(path)
}

export function loadDashboardResource<T>(path: string, load: () => Promise<T>): Promise<T> {
  // The dashboard establishes this scope from /auth/me before rendering pages.
  // Never reuse a response while the active organization is still unknown.
  if (currentScope === 'anonymous' || !isDashboardResourcePath(path)) return load()

  const key = scopedKey(path)
  const entry = resources.get(key)
  const ttlMs = path.split('?')[0] === '/api/v1/integrations' ? CATALOG_TTL_MS : RESOURCE_TTL_MS
  if (entry && Date.now() - entry.updatedAt < ttlMs) return Promise.resolve(entry.data as T)
  resources.delete(key)

  const pending = pendingResources.get(key)
  if (pending) return pending as Promise<T>

  const requestRevision = revision
  const request = load().then(data => {
    // A completed mutation or org switch invalidates reads that started earlier.
    // Their response can finish, but must not repopulate the next navigation.
    if (requestRevision === revision) {
      if (resources.size >= MAX_RESOURCE_ENTRIES) resources.delete(resources.keys().next().value!)
      resources.set(key, { data, updatedAt: Date.now() })
    }
    return data
  }).finally(() => {
    if (pendingResources.get(key) === request) pendingResources.delete(key)
  })
  pendingResources.set(key, request)
  return request
}
