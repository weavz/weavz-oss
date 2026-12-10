// Injected into the document head by Vite so config loads before the app bundle.
// This contains only public provider availability, never credentials or user data.
(() => {
  const apiBase = __WEAVZ_API_BASE__
  const initialSnapshot = __WEAVZ_AUTH_PROVIDER_SNAPSHOT__
  const cacheKey = `weavz-auth-providers:${apiBase}`
  const maxAge = 60_000
  const keys = ['email', 'github', 'google', 'microsoft', 'apple']
  const publicFlags = (data) => data && keys.every((key) => typeof data[key] === 'boolean')
    ? Object.fromEntries(keys.map((key) => [key, data[key]])) : null
  const seed = initialSnapshot?.apiBase === apiBase
    && Number.isFinite(initialSnapshot.generatedAt) && initialSnapshot.generatedAt > 0
    && initialSnapshot.generatedAt <= Date.now() + maxAge
    ? publicFlags(initialSnapshot.providers) : null
  // The deployment/runtime hint is public UI configuration, never an auth grant.
  // Keep it visible while the authoritative server configuration refreshes.
  const store = { apiBase, data: seed, expiresAt: 0, pending: null, load }

  try {
    const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null')
    const flags = publicFlags(cached?.data)
    if (flags && Number.isFinite(cached.expiresAt) && cached.expiresAt > Date.now() && cached.expiresAt <= Date.now() + maxAge
      && (!seed || cached.expiresAt - maxAge >= initialSnapshot.generatedAt)) {
      store.data = flags
      store.expiresAt = cached.expiresAt
    }
  } catch {
    // Private browsing or disabled storage must not prevent sign-in.
  }

  function load(force = false) {
    if (!force && store.data && store.expiresAt > Date.now()) return Promise.resolve(store.data)
    if (store.pending) return store.pending

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5_000)
    store.pending = fetch(`${apiBase}/api/v1/auth/providers`, {
      credentials: 'omit',
      cache: force ? 'no-store' : 'default',
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error('Sign-in options could not be loaded')
        return response.json()
      })
      .then((data) => {
        const flags = publicFlags(data)
        if (!flags) throw new Error('Invalid sign-in options')
        store.data = flags
        store.expiresAt = Date.now() + maxAge
        try {
          sessionStorage.setItem(cacheKey, JSON.stringify({ data: flags, expiresAt: store.expiresAt }))
        } catch {
          // The in-memory snapshot still works when storage is unavailable.
        }
        return flags
      })
      .finally(() => {
        clearTimeout(timeout)
        store.pending = null
      })
    return store.pending
  }

  window.__weavzAuthProviders = store
  if (window.location.pathname === '/login') void load().catch(() => {})
})()
