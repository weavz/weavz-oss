export type AuthRecord = Record<string, unknown>

function isRecord(value: unknown): value is AuthRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function customAuthProps<T extends AuthRecord>(auth: unknown, label = 'Connection authentication'): T {
  const value = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (!isRecord(value)) {
    throw new Error(`${label} is required.`)
  }
  return value as T
}

export function legacySecretTextValue(auth: unknown): string | null {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isRecord(auth)) {
    const direct = auth.secret_text
    if (typeof direct === 'string' && direct.trim()) return direct.trim()
    if (isRecord(auth.props)) {
      const nested = auth.props.secret_text
      if (typeof nested === 'string' && nested.trim()) return nested.trim()
    }
  }
  return null
}

export function customAuthPropsWithLegacySecret<T extends AuthRecord>(
  auth: unknown,
  mapSecret: (secret: string) => T,
  label = 'Connection authentication',
): T {
  const legacySecret = legacySecretTextValue(auth)
  if (legacySecret) return mapSecret(legacySecret)
  return customAuthProps<T>(auth, label)
}

export function secretTextValue(auth: unknown, label = 'API key'): string {
  const value = legacySecretTextValue(auth)
  if (value) return value
  throw new Error(`${label} is required.`)
}

export function oauthAccessToken(auth: unknown, label = 'OAuth access token'): string {
  if (isRecord(auth) && typeof auth.access_token === 'string' && auth.access_token.trim()) {
    return auth.access_token.trim()
  }
  if (isRecord(auth) && isRecord(auth.props) && typeof auth.props.access_token === 'string' && auth.props.access_token.trim()) {
    return auth.props.access_token.trim()
  }
  throw new Error(`${label} is required.`)
}
