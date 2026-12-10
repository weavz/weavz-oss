import type { AuthProviders } from '@/lib/api'

interface AuthProviderStore {
  apiBase: string
  data: AuthProviders | null
  expiresAt: number
  load: (force?: boolean) => Promise<AuthProviders>
}

declare global {
  interface Window {
    __weavzAuthProviders?: AuthProviderStore
  }
}

function getStore() {
  const store = window.__weavzAuthProviders
  return store?.apiBase === (import.meta.env.VITE_API_URL || '') ? store : undefined
}

export function getAuthProviderSnapshot(): AuthProviders | null {
  const store = getStore()
  return store?.data ?? null
}

export function loadAuthProviders(force = false): Promise<AuthProviders> {
  const store = getStore()
  if (!store) return Promise.reject(new Error('Sign-in options could not be loaded'))
  return store.load(force)
}
