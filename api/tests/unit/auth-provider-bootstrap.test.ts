import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('../../../dashboard/src/lib/auth-providers-bootstrap.js', import.meta.url), 'utf8')
const enabled = { email: true, github: true, google: true, microsoft: true, apple: false }

function bootstrap(options: {
  pathname?: string
  apiBase?: string
  cached?: unknown
  snapshot?: unknown
  fetch?: ReturnType<typeof vi.fn>
  storageUnavailable?: boolean
} = {}) {
  const apiBase = options.apiBase ?? 'https://platform.example.com'
  const fetch = options.fetch ?? vi.fn().mockResolvedValue({ ok: true, json: async () => enabled })
  const storage = new Map<string, string>()
  if (options.cached !== undefined) storage.set(`weavz-auth-providers:${apiBase}`, JSON.stringify(options.cached))
  const window: any = { location: { pathname: options.pathname ?? '/login' } }
  const sessionStorage = {
    getItem: (key: string) => {
      if (options.storageUnavailable) throw new Error('Storage disabled')
      return storage.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (options.storageUnavailable) throw new Error('Storage disabled')
      storage.set(key, value)
    },
  }
  runInNewContext(source.replace('__WEAVZ_API_BASE__', JSON.stringify(apiBase))
    .replace('__WEAVZ_AUTH_PROVIDER_SNAPSHOT__', JSON.stringify(options.snapshot ?? null)), {
    window, sessionStorage, fetch, AbortController, setTimeout, clearTimeout, Date,
  })
  return { store: window.__weavzAuthProviders, fetch, storage }
}

describe('public sign-in provider bootstrap', () => {
  it('makes the deployment flags available immediately while the first live GET is still pending', async () => {
    let release!: (response: unknown) => void
    const fetch = vi.fn(() => new Promise(resolve => { release = resolve }))
    const snapshot = { apiBase: 'https://platform.example.com', providers: enabled, generatedAt: Date.now() }
    const { store } = bootstrap({ snapshot, fetch })
    expect(store.data).toEqual(enabled)
    expect(store.data.apple).toBe(false)
    expect(store.expiresAt).toBe(0)
    expect(fetch).toHaveBeenCalledOnce()
    const changed = { ...enabled, google: false, apple: true }
    release({ ok: true, json: async () => changed })
    expect(await store.pending).toEqual(changed)
    expect(store.data).toEqual(changed)
  })

  it.each([
    { apiBase: 'https://other.example.com', providers: enabled, generatedAt: Date.now() },
    { apiBase: 'https://platform.example.com', providers: { ...enabled, google: 'true' }, generatedAt: Date.now() },
    { apiBase: 'https://platform.example.com', providers: enabled, generatedAt: Date.now() + 86_400_000 },
  ])('does not use invalid or other-environment deployment flags', async (snapshot) => {
    const { store } = bootstrap({ snapshot })
    expect(store.data).toBeNull()
    await store.pending
    expect(store.data).toEqual(enabled)
  })

  it('retains deployment flags after a failed refresh and lets an explicit retry recover', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...enabled, google: false }) })
    const { store, storage } = bootstrap({ snapshot: { apiBase: 'https://platform.example.com', providers: enabled, generatedAt: Date.now() }, fetch })
    await expect(store.pending).rejects.toThrow('offline')
    expect(store.data).toEqual(enabled)
    expect(storage.size).toBe(0)
    expect(await store.load(true)).toEqual({ ...enabled, google: false })
  })

  it('prefers only a live cache newer than the deployment snapshot', async () => {
    const now = Date.now()
    const cached = { data: { ...enabled, google: false }, expiresAt: now + 30_000 }
    const newest = bootstrap({ cached, snapshot: { apiBase: 'https://platform.example.com', providers: enabled, generatedAt: now - 1_000 } })
    expect(newest.store.data).toEqual(enabled)
    await newest.store.pending
    const live = bootstrap({ cached, snapshot: { apiBase: 'https://platform.example.com', providers: enabled, generatedAt: now - 120_000 } })
    expect(live.store.data).toEqual(cached.data)
    expect(live.fetch).not.toHaveBeenCalled()
    await live.store.load(true)
    expect(live.fetch).toHaveBeenCalledOnce()
    expect(live.fetch.mock.calls[0][1]).toMatchObject({ cache: 'no-store' })
  })

  it('copies only public booleans into the store and browser cache', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...enabled, internal: 'not-a-real-secret' }) })
    const { store, storage } = bootstrap({ fetch })
    await store.pending
    expect(Object.keys(store.data).sort()).toEqual(Object.keys(enabled).sort())
    expect([...storage.values()].join()).not.toContain('not-a-real-secret')
  })

  it('starts before the app mounts on the first visit, without credentials or a CORS preflight header', async () => {
    const { store, fetch } = bootstrap()
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][0]).toBe('https://platform.example.com/api/v1/auth/providers')
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'omit' })
    expect(fetch.mock.calls[0][1].headers).toBeUndefined()
    const pending = store.pending
    expect(store.load()).toBe(pending)
    await pending
    // The login component's first state initializer reads the resolved snapshot.
    expect(store.data).toEqual(enabled)
    expect(store.expiresAt).toBeGreaterThan(Date.now())
    await store.load()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('uses only a fresh validated snapshot, preserving disabled providers', async () => {
    const data = { ...enabled, github: false, google: false, microsoft: false }
    const { store, fetch } = bootstrap({ cached: { data, expiresAt: Date.now() + 30_000 } })
    expect(store.data).toEqual(data)
    expect(await store.load()).toEqual(data)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { data: enabled, expiresAt: Date.now() - 1 },
    { data: { ...enabled, google: 'true' }, expiresAt: Date.now() + 30_000 },
    { data: enabled, expiresAt: Date.now() + 86_400_000 },
  ])('refreshes stale or invalid public snapshots', async (cached) => {
    const { store, fetch } = bootstrap({ cached })
    expect(store.data).toBeNull()
    await store.load()
    expect(fetch).toHaveBeenCalledOnce()
    expect(store.data).toEqual(enabled)
  })

  it('supports same-origin self-hosted dashboards without guessing enabled providers', async () => {
    const data = { email: true, github: false, google: false, microsoft: false, apple: false }
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => data })
    const { store } = bootstrap({ apiBase: '', fetch, storageUnavailable: true })
    await store.load()
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/auth/providers')
    expect(store.data).toEqual(data)
  })

  it('does not add a configuration request to authenticated dashboard navigation', async () => {
    const { store, fetch } = bootstrap({ pathname: '/workspaces' })
    expect(fetch).not.toHaveBeenCalled()
    await store.load() // The SPA may later navigate to the login page.
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('allows retry after a failed prefetch and never persists a failed or malformed response', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ error: 'Unavailable' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => enabled })
    const { store, storage } = bootstrap({ fetch })
    await expect(store.pending).rejects.toThrow('Sign-in options could not be loaded')
    await expect(store.load()).rejects.toThrow('Invalid sign-in options')
    expect(store.data).toBeNull()
    expect(storage.size).toBe(0)
    expect(await store.load()).toEqual(enabled)
    expect(storage.size).toBe(1)
  })
})
