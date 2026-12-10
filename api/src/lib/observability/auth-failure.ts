import type { Logger } from '@weavz/core/observability'

// An exception may contain a callback URL, provider response or credentials.
// Record only the coarse flow; never pass the exception to a logger.
export function recordAuthException(logger: Logger | undefined, method: string, path: string): void {
  const flow = method === 'GET' && /^\/api\/auth\/callback\/(google|github|microsoft|apple)$/.test(path)
    ? 'social_callback'
    : method === 'POST' && path === '/api/auth/sign-in/email' ? 'email'
    : method === 'POST' && path === '/api/auth/sign-in/social' ? 'social'
    : 'other_auth'
  logger?.warn('auth.handler.failed', { flow, category: 'unexpected' })
}

// Report bounded categories only. Never log a URL, response message, account
// identifier, provider name, callback parameter, or unrecognized error code.
export async function recordAuthFailure(logger: Logger | undefined, method: string, path: string, response: Response): Promise<void> {
  if (!logger) return
  if (method === 'GET' && /^\/api\/auth\/callback\/(google|github|microsoft|apple)$/.test(path)) {
    let category: string | null = response.status >= 500 ? 'unavailable' : response.status >= 400 ? 'other' : null
    if (response.status >= 300 && response.status < 400) {
      try {
        const location = response.headers.get('location')
        if (!location) return
        const destination = new URL(location, 'https://invalid.example')
        // BetterAuth sends callback failures to the dashboard login page. Do not
        // interpret arbitrary successful application redirects as auth failures.
        if (destination.pathname !== '/login') return
        const code = destination.searchParams.get('error')
        if (!code) return
        if (code === 'access_denied') category = 'provider_denied'
        else if (code === 'state_mismatch' || code === 'state_expired' || code === 'state_not_found' || code === 'state_invalid') category = 'session_expired_or_changed'
        else if (code === 'email_not_found' || code === 'user_email_not_found') category = 'email_unavailable'
        else if (code === 'oauth_provider_not_found') category = 'provider_unavailable'
        else if (code === 'invalid_code' || code === 'no_code') category = 'authorization_failed'
        else category = 'other'
      } catch { return }
    }
    if (category) logger.warn('auth.sign_in.failed', { flow: 'social_callback', category })
    return
  }
  if (method !== 'POST' || response.status < 400) return
  const flow = path === '/api/auth/sign-in/email' ? 'email' : path === '/api/auth/sign-in/social' ? 'social' : null
  if (!flow) return

  let category = response.status >= 500 ? 'unavailable' : 'other'
  if (response.status < 500) {
    try {
      const data: unknown = await response.clone().json()
      const code = data && typeof data === 'object' && 'code' in data ? data.code : undefined
      if (code === 'EMAIL_NOT_VERIFIED') category = 'email_unverified'
      else if (code === 'INVALID_EMAIL_OR_PASSWORD') category = 'invalid_credentials'
      else if (response.status === 429) category = 'rate_limited'
    } catch {
      if (response.status === 429) category = 'rate_limited'
    }
  }
  logger.warn('auth.sign_in.failed', { flow, category })
}
