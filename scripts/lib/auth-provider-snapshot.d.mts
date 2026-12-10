export interface PublicAuthProviders {
  email: boolean
  github: boolean
  google: boolean
  microsoft: boolean
  apple: boolean
}
export interface AuthProviderSnapshot {
  apiBase: string
  providers: PublicAuthProviders
  generatedAt: number
}
export const AUTH_SNAPSHOT_START: string
export const AUTH_SNAPSHOT_END: string
export function pickPublicAuthProviders(value: unknown): PublicAuthProviders | null
export function validateAuthProviderSnapshot(value: unknown, apiBase: string, now?: number): AuthProviderSnapshot | null
export function fetchAuthProviderSnapshot(apiBase: string, fetcher?: typeof globalThis.fetch): Promise<AuthProviderSnapshot | null>
export function readEmbeddedAuthSnapshot(html: string, apiBase: string): AuthProviderSnapshot | null
