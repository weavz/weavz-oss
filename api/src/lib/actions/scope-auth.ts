import { ConnectionType } from '@weavz/core/types'

/**
 * Scope credentials before passing to integration actions.
 * OAuth2 connections only receive access_token + provider-specific data/props.
 * This prevents leaking refresh_token, client_id, and other sensitive fields
 * to third-party integration code (especially in shard workers).
 */
/** Fields that must never reach integration code, shard workers, or native executors. */
const SENSITIVE_DATA_KEYS = new Set([
  'refresh_token', 'client_secret', 'client_id',
])

function stripSensitiveFields(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data
  if (Array.isArray(data)) return data.map((item) => stripSensitiveFields(item))

  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (!SENSITIVE_DATA_KEYS.has(key)) {
      cleaned[key] = stripSensitiveFields(value)
    }
  }
  return cleaned
}

export function scopeAuthForAction(connectionValue: Record<string, unknown>): Record<string, unknown> {
  const type = connectionValue.type as string
  if (
    type === ConnectionType.OAUTH2 ||
    type === ConnectionType.CLOUD_OAUTH2 ||
    type === ConnectionType.PLATFORM_OAUTH2
  ) {
    return {
      type: connectionValue.type,
      access_token: connectionValue.access_token,
      token_type: connectionValue.token_type,
      data: stripSensitiveFields(connectionValue.data),
      props: stripSensitiveFields(connectionValue.props),
    }
  }
  // SECRET_TEXT, BASIC_AUTH, CUSTOM_AUTH — pass as-is (these ARE the credentials)
  return connectionValue
}

export function scopeResolvedAuthForAction(auth: unknown): unknown {
  if (!auth || typeof auth !== 'object') return auth ?? null

  const value = (auth as { value?: unknown }).value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return scopeAuthForAction(value as Record<string, unknown>)
  }

  if (Array.isArray(auth)) return auth
  return scopeAuthForAction(auth as Record<string, unknown>)
}
