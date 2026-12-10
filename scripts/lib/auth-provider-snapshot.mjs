const keys = ['email', 'github', 'google', 'microsoft', 'apple']
export const AUTH_SNAPSHOT_START = '/*weavz-auth-providers:start*/'
export const AUTH_SNAPSHOT_END = '/*weavz-auth-providers:end*/'

/** Copy only the public booleans; never embed arbitrary response fields. */
export function pickPublicAuthProviders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!keys.every(key => typeof value[key] === 'boolean')) return null
  return Object.fromEntries(keys.map(key => [key, value[key]]))
}

export function validateAuthProviderSnapshot(value, apiBase, now = Date.now()) {
  if (!value || value.apiBase !== apiBase || !Number.isFinite(value.generatedAt)
    || value.generatedAt <= 0 || value.generatedAt > now + 60_000) return null
  const providers = pickPublicAuthProviders(value.providers)
  return providers ? { apiBase, providers, generatedAt: value.generatedAt } : null
}

export async function fetchAuthProviderSnapshot(apiBase, fetcher = globalThis.fetch) {
  if (!apiBase) return null // Same-origin Node hosting injects its runtime flags.
  let url
  try { url = new URL(apiBase) } catch { throw new Error('Dashboard API URL must be a plain HTTP(S) origin') }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== apiBase
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Dashboard API URL must be a plain HTTP(S) origin')
  }
  const response = await fetcher(`${apiBase}/api/v1/auth/providers`, {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error(`Public sign-in configuration returned HTTP ${response.status}`)
  let value
  try { value = await response.json() } catch { throw new Error('Public sign-in configuration is not valid JSON') }
  const providers = pickPublicAuthProviders(value)
  if (!providers) throw new Error('Public sign-in configuration must contain the five boolean availability flags')
  return { apiBase, providers, generatedAt: Date.now() }
}

export function readEmbeddedAuthSnapshot(html, apiBase) {
  const start = html.indexOf(AUTH_SNAPSHOT_START)
  const end = html.indexOf(AUTH_SNAPSHOT_END)
  if (start < 0 || end <= start || html.indexOf(AUTH_SNAPSHOT_START, start + 1) >= 0) return null
  try {
    return validateAuthProviderSnapshot(JSON.parse(html.slice(start + AUTH_SNAPSHOT_START.length, end)), apiBase)
  } catch { return null }
}
