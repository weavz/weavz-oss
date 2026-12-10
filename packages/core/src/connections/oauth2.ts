import { oauthApps, connections, type Connection } from '../db/schema'
import { encryptObject, decryptObject, type EncryptedObject } from '../crypto/encryption'
import { withLock } from '../kv/dedup'
import { eq, and, isNull, or, desc } from 'drizzle-orm'
import type { Database } from '../db/client'
import type { CacheProvider } from '../providers/types'
import {
  type OAuth2ConnectionValue,
  type BaseOAuth2ConnectionValue,
  type IntegrationOAuth2Config,
  type OAuth2AuthorizeParams,
  type OAuth2AuthorizeResponse,
  type OAuth2ClaimParams,
  type ConnectionValue,
  ConnectionType,
  OAuth2GrantType,
  OAuth2AuthorizationMethod,
  isOAuth2TokenExpired,
} from '../types/connection'
import { assertSafeOAuthEndpointUrl } from './oauth-endpoints'

// ============================================================================
// PKCE HELPERS (Web Crypto API — works on both Node.js and CF Workers)
// ============================================================================

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateCodeVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return bytesToBase64Url(bytes)
}

export async function generateCodeChallenge(verifier: string, method: 'S256' | 'plain' = 'S256'): Promise<string> {
  if (method === 'plain') return verifier
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return bytesToBase64Url(new Uint8Array(hash))
}

export function generateState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return bytesToHex(bytes)
}

function resolveExpiresIn(tokenResponse: Record<string, unknown>): number | undefined {
  if (typeof tokenResponse.expires_in === 'number') return tokenResponse.expires_in
  if (typeof tokenResponse.expires_in === 'string') {
    const parsed = Number(tokenResponse.expires_in)
    if (Number.isFinite(parsed)) return parsed
  }
  if (typeof tokenResponse.expires_at === 'string') {
    const expiresAtMs = new Date(tokenResponse.expires_at).getTime()
    if (Number.isFinite(expiresAtMs)) {
      return Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000))
    }
  }
  return undefined
}

// ============================================================================
// OAUTH APP RESOLUTION
// ============================================================================

export interface ResolvedOAuthApp {
  id: string
  clientId: string
  clientSecret: string
  config?: Partial<IntegrationOAuth2Config>
}

function normalizeOAuthExtraParams(extraParams: unknown): Record<string, string> | undefined {
  if (!extraParams || typeof extraParams !== 'object' || Array.isArray(extraParams)) return undefined
  const entries = Object.entries(extraParams as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0)
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function resolvedAppConfig(app: typeof oauthApps.$inferSelect): Partial<IntegrationOAuth2Config> {
  const config: Partial<IntegrationOAuth2Config> = {}
  const scope = app.scope?.split(' ').filter(Boolean)
  const extra = normalizeOAuthExtraParams(app.extraParams)

  if (app.authUrl) config.authUrl = app.authUrl
  if (app.tokenUrl) config.tokenUrl = app.tokenUrl
  if (scope?.length) config.scope = scope
  if (extra) config.extra = extra

  return config
}

function mergeOAuthConfig(
  base: IntegrationOAuth2Config,
  override?: Partial<IntegrationOAuth2Config>,
): IntegrationOAuth2Config {
  const definedOverride = Object.fromEntries(
    Object.entries(override ?? {}).filter(([, value]) => value !== undefined),
  ) as Partial<IntegrationOAuth2Config>

  return {
    ...base,
    ...definedOverride,
    scope: definedOverride.scope && definedOverride.scope.length > 0 ? definedOverride.scope : base.scope,
    extra: {
      ...(base.extra ?? {}),
      ...(definedOverride.extra ?? {}),
    },
  }
}

const SIMPLE_PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g
const ANY_PLACEHOLDER_RE = /\{([^{}]+)\}/g

function stringInterpolationProps(props: unknown): Record<string, string> {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return {}

  return Object.fromEntries(
    Object.entries(props as Record<string, unknown>)
      .filter((entry): entry is [string, string | number | boolean] => {
        const value = entry[1]
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      })
      .map(([key, value]) => [key, String(value)]),
  )
}

function validateUrl(value: string, fieldName: string, options: { requireHttps?: boolean; publicEndpoint?: boolean } = {}): void {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`OAuth2 ${fieldName} is not a valid URL after auth prop interpolation`)
  }
  if (options.requireHttps && url.protocol !== 'https:') {
    throw new Error(`OAuth2 ${fieldName} must use HTTPS after auth prop interpolation`)
  }
  if (options.publicEndpoint) {
    assertSafeOAuthEndpointUrl(value, fieldName)
  }
}

function interpolateOAuthTemplate(
  value: string,
  props: Record<string, string>,
  fieldName: string,
  urlPlaceholderNames?: Set<string>,
): string {
  const missing = new Set<string>()
  const urlNames = urlPlaceholderNames ?? new Set<string>()
  const interpolated = value.replace(SIMPLE_PLACEHOLDER_RE, (match, propName: string) => {
    const propValue = props[propName]
    if (propValue === undefined || propValue === '') {
      missing.add(propName)
      return match
    }
    if ((fieldName === 'authUrl' || fieldName === 'tokenUrl') && !/(url|uri)$/i.test(propName) && /[/:?#@\\]/.test(propValue)) {
      throw new Error(`OAuth2 ${fieldName} auth prop {${propName}} must be a URL-safe component`)
    }
    if (/(url|uri)$/i.test(propName)) urlNames.add(propName)
    return propValue
  })

  const unresolved = new Set<string>()
  let match: RegExpExecArray | null
  ANY_PLACEHOLDER_RE.lastIndex = 0
  while ((match = ANY_PLACEHOLDER_RE.exec(interpolated))) {
    unresolved.add(match[1])
  }
  for (const propName of missing) unresolved.add(propName)

  if (unresolved.size > 0) {
    throw new Error(`OAuth2 ${fieldName} contains unresolved auth prop placeholder(s): ${Array.from(unresolved).join(', ')}`)
  }

  return interpolated
}

function resolveOAuthConfigTemplates(
  config: IntegrationOAuth2Config,
  props: unknown,
): IntegrationOAuth2Config {
  const interpolationProps = stringInterpolationProps(props)
  const urlPlaceholderNames = new Set<string>()
  const authUrl = interpolateOAuthTemplate(config.authUrl, interpolationProps, 'authUrl', urlPlaceholderNames)
  const tokenUrl = interpolateOAuthTemplate(config.tokenUrl, interpolationProps, 'tokenUrl', urlPlaceholderNames)
  const scope = (config.scope ?? []).map((scopeValue) => interpolateOAuthTemplate(scopeValue, interpolationProps, 'scope', urlPlaceholderNames))

  validateUrl(authUrl, 'authUrl', { publicEndpoint: true })
  validateUrl(tokenUrl, 'tokenUrl', { publicEndpoint: true })

  for (const propName of urlPlaceholderNames) {
    validateUrl(interpolationProps[propName], `auth prop {${propName}}`, { requireHttps: true, publicEndpoint: true })
  }
  for (const scopeValue of scope) {
    if (/^https?:\/\//i.test(scopeValue)) validateUrl(scopeValue, 'scope', { requireHttps: true, publicEndpoint: true })
  }

  return {
    ...config,
    authUrl,
    tokenUrl,
    scope,
  }
}

export async function getOAuthApp(
  db: Database,
  encryptionKey: string,
  integrationName: string,
  orgId?: string,
  oauthAppId?: string
): Promise<ResolvedOAuthApp | null> {
  // If explicit oauthAppId provided, fetch that specific row (scoped to org or platform)
  if (oauthAppId) {
    const conditions = [
      eq(oauthApps.id, oauthAppId),
      eq(oauthApps.integrationName, integrationName),
    ]
    // Defense-in-depth: only allow platform apps (orgId IS NULL) or apps belonging to this org
    if (orgId) {
      conditions.push(or(isNull(oauthApps.orgId), eq(oauthApps.orgId, orgId))!)
    } else {
      conditions.push(isNull(oauthApps.orgId))
    }
    const [app] = await db
      .select()
      .from(oauthApps)
      .where(and(...conditions))
      .limit(1)

    if (app) {
      const clientSecret = await decryptObject<string>(app.clientSecret as EncryptedObject, encryptionKey)
      return {
        id: app.id,
        clientId: app.clientId,
        clientSecret,
        config: resolvedAppConfig(app),
      }
    }
    return null
  }

  // Default resolution: org-specific first, then platform default
  if (orgId) {
    const [orgApp] = await db
      .select()
      .from(oauthApps)
      .where(and(eq(oauthApps.orgId, orgId), eq(oauthApps.integrationName, integrationName)))
      .orderBy(desc(oauthApps.createdAt))
      .limit(1)

    if (orgApp) {
      const clientSecret = await decryptObject<string>(orgApp.clientSecret as EncryptedObject, encryptionKey)
      return {
        id: orgApp.id,
        clientId: orgApp.clientId,
        clientSecret,
        config: resolvedAppConfig(orgApp),
      }
    }
  }

  const [platformApp] = await db
    .select()
    .from(oauthApps)
    .where(and(isNull(oauthApps.orgId), eq(oauthApps.integrationName, integrationName)))
    .orderBy(desc(oauthApps.createdAt))
    .limit(1)

  if (platformApp) {
    const clientSecret = await decryptObject<string>(platformApp.clientSecret as EncryptedObject, encryptionKey)
    return {
      id: platformApp.id,
      clientId: platformApp.clientId,
      clientSecret,
      config: resolvedAppConfig(platformApp),
    }
  }

  return null
}

// ============================================================================
// AUTHORIZATION URL GENERATION
// ============================================================================

export async function generateAuthorizationUrl(
  db: Database,
  encryptionKey: string,
  orgId: string,
  params: OAuth2AuthorizeParams,
  integrationAuthConfig: IntegrationOAuth2Config,
  oauthAppId?: string
): Promise<OAuth2AuthorizeResponse> {
  const oauthApp = await getOAuthApp(db, encryptionKey, params.integrationName, orgId, oauthAppId)
  if (!oauthApp) {
    throw new Error(`No OAuth app configured for integration: ${params.integrationName}`)
  }

  const oauthConfig = resolveOAuthConfigTemplates(
    mergeOAuthConfig(integrationAuthConfig, oauthApp.config),
    params.props,
  )
  const state = generateState()
  const authUrl = new URL(oauthConfig.authUrl)

  authUrl.searchParams.set('client_id', oauthApp.clientId)
  authUrl.searchParams.set('redirect_uri', params.redirectUrl)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('state', state)

  const scope = params.scope || oauthConfig.scope || []
  if (scope.length > 0) {
    authUrl.searchParams.set('scope', scope.join(' '))
  }

  let codeVerifier: string | undefined
  if (oauthConfig.pkce) {
    codeVerifier = generateCodeVerifier()
    const method = oauthConfig.pkceMethod || 'S256'
    const codeChallenge = await generateCodeChallenge(codeVerifier, method)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', method)
  }

  if (oauthConfig.prompt && oauthConfig.prompt !== 'omit') {
    authUrl.searchParams.set('prompt', oauthConfig.prompt)
  }

  if (oauthConfig.extra) {
    for (const [key, value] of Object.entries(oauthConfig.extra)) {
      authUrl.searchParams.set(key, value)
    }
  }

  // Platform safeguard: Google OAuth requires access_type=offline for refresh tokens.
  // Ensure it's always set for Google auth URLs even if the integration config omits it.
  if (authUrl.hostname === 'accounts.google.com') {
    if (!authUrl.searchParams.has('access_type')) {
      authUrl.searchParams.set('access_type', 'offline')
    }
    if (!authUrl.searchParams.has('prompt')) {
      authUrl.searchParams.set('prompt', 'consent')
    }
  }

  if (params.extraParams) {
    for (const [key, value] of Object.entries(params.extraParams)) {
      authUrl.searchParams.set(key, value)
    }
  }

  return { authorizationUrl: authUrl.toString(), state, codeVerifier }
}

// ============================================================================
// TOKEN EXCHANGE
// ============================================================================

export async function claimOAuth2Token(
  db: Database,
  encryptionKey: string,
  orgId: string,
  params: OAuth2ClaimParams,
  integrationAuthConfig: IntegrationOAuth2Config,
  oauthAppId?: string
): Promise<OAuth2ConnectionValue> {
  const oauthApp = await getOAuthApp(db, encryptionKey, params.integrationName, orgId, oauthAppId)
  if (!oauthApp) {
    throw new Error(`No OAuth app configured for integration: ${params.integrationName}`)
  }

  const oauthConfig = resolveOAuthConfigTemplates(mergeOAuthConfig(integrationAuthConfig, oauthApp.config), params.props)
  const tokenUrl = oauthConfig.tokenUrl
  const grantType = params.grantType || oauthConfig.grantType || OAuth2GrantType.AUTHORIZATION_CODE
  const authorizationMethod = oauthConfig.authorizationMethod || OAuth2AuthorizationMethod.BODY

  const body = new URLSearchParams()
  body.set('grant_type', grantType)

  if (grantType === OAuth2GrantType.AUTHORIZATION_CODE) {
    body.set('code', params.code)
    body.set('redirect_uri', params.redirectUrl)
    if (params.codeVerifier) {
      body.set('code_verifier', params.codeVerifier)
    }
  } else if (grantType === OAuth2GrantType.CLIENT_CREDENTIALS) {
    const scope = params.scope || oauthConfig.scope?.join(' ')
    if (scope) body.set('scope', scope)
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  }

  if (authorizationMethod === OAuth2AuthorizationMethod.BODY) {
    body.set('client_id', oauthApp.clientId)
    body.set('client_secret', oauthApp.clientSecret)
  } else {
    const credentials = btoa(`${oauthApp.clientId}:${oauthApp.clientSecret}`)
    headers['Authorization'] = `Basic ${credentials}`
  }

  const response = await fetch(tokenUrl, { method: 'POST', headers, body: body.toString(), redirect: 'manual' })

  // Never follow a redirect carrying client credentials or expose provider error bodies.
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`OAuth2 token exchange failed: ${response.status}`)
  }
  if (!response.ok) {
    throw new Error(`OAuth2 token exchange failed: ${response.status}`)
  }

  const tokenResponse = (await response.json()) as Record<string, unknown>

  return {
    type: ConnectionType.OAUTH2,
    access_token: tokenResponse.access_token as string,
    refresh_token: tokenResponse.refresh_token as string | undefined,
    expires_in: resolveExpiresIn(tokenResponse),
    claimed_at: Math.floor(Date.now() / 1000),
    token_url: tokenUrl,
    scope: tokenResponse.scope as string | undefined,
    token_type: tokenResponse.token_type as string | undefined,
    client_id: oauthApp.clientId,
    redirect_url: params.redirectUrl,
    grant_type: grantType,
    authorization_method: authorizationMethod,
    data: tokenResponse,
    props: params.props,
  }
}

// ============================================================================
// TOKEN REFRESH
// ============================================================================

export async function refreshOAuth2Token(
  connectionValue: OAuth2ConnectionValue,
  db: Database,
  encryptionKey: string,
  orgId: string,
  integrationName: string,
  oauthAppId?: string
): Promise<OAuth2ConnectionValue> {
  const {
    refresh_token, token_url, client_id,
    grant_type, authorization_method, scope, props,
  } = connectionValue

  // Use the connection's oauthAppId to resolve the correct OAuth app credentials
  const oauthApp = await getOAuthApp(db, encryptionKey, integrationName, orgId, oauthAppId)
  if (!oauthApp) {
    throw new OAuth2RefreshError(`No OAuth app found for integration: ${integrationName}`, true)
  }

  const body = new URLSearchParams()

  if (grant_type === OAuth2GrantType.CLIENT_CREDENTIALS) {
    body.set('grant_type', OAuth2GrantType.CLIENT_CREDENTIALS)
    if (scope) body.set('scope', scope)
  } else {
    if (!refresh_token) throw new OAuth2RefreshError('No refresh token available. Please re-authenticate.', true)
    body.set('grant_type', 'refresh_token')
    body.set('refresh_token', refresh_token)
    // WakaTime requires the original authorization redirect URI on refresh.
    if (integrationName === 'wakatime') {
      if (!connectionValue.redirect_url) throw new OAuth2RefreshError('WakaTime connection is missing its redirect URI. Please re-authenticate.', true)
      body.set('redirect_uri', connectionValue.redirect_url)
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  }

  const authMethod = authorization_method || OAuth2AuthorizationMethod.BODY
  if (authMethod === OAuth2AuthorizationMethod.BODY) {
    body.set('client_id', client_id)
    body.set('client_secret', oauthApp.clientSecret)
  } else {
    const credentials = btoa(`${client_id}:${oauthApp.clientSecret}`)
    headers['Authorization'] = `Basic ${credentials}`
  }

  const response = await fetch(token_url, { method: 'POST', headers, body: body.toString(), redirect: 'manual' })

  if (response.status >= 300 && response.status < 400) {
    throw new OAuth2RefreshError(`OAuth2 token refresh failed: ${response.status}`, false)
  }
  if (!response.ok) {
    // Preserve the standard revoked-token signal, but never return provider-supplied text.
    let invalidGrant = false
    try {
      const errorJson = await response.json() as { error?: unknown }
      invalidGrant = errorJson?.error === 'invalid_grant'
    } catch { /* Provider errors need not be JSON. */ }
    if (invalidGrant) throw new OAuth2RefreshError('Access revoked or refresh token expired', true)
    throw new OAuth2RefreshError(`OAuth2 token refresh failed: ${response.status}`, false)
  }

  const tokenResponse = (await response.json()) as Record<string, unknown>

  return {
    ...connectionValue,
    access_token: tokenResponse.access_token as string,
    refresh_token: (tokenResponse.refresh_token as string | undefined) || refresh_token,
    expires_in: resolveExpiresIn(tokenResponse) ?? connectionValue.expires_in,
    claimed_at: Math.floor(Date.now() / 1000),
    scope: (tokenResponse.scope as string | undefined) || scope,
    token_type: (tokenResponse.token_type as string | undefined) || connectionValue.token_type,
    props,
  }
}

export class OAuth2RefreshError extends Error {
  constructor(message: string, public readonly isPermanent: boolean) {
    super(message)
    this.name = 'OAuth2RefreshError'
  }
}

// ============================================================================
// CONNECTION RETRIEVAL WITH AUTO-REFRESH
// ============================================================================

export async function getConnectionWithRefresh(
  db: Database,
  cache: CacheProvider,
  encryptionKey: string,
  orgId: string,
  externalId: string,
  integrationName?: string,
  authMethodKey?: string | null,
): Promise<Connection | null> {
  const lookupConditions = [
    eq(connections.orgId, orgId),
    eq(connections.externalId, externalId),
  ]
  if (integrationName) lookupConditions.push(eq(connections.integrationName, integrationName))
  if (authMethodKey) lookupConditions.push(eq(connections.authMethodKey, authMethodKey))

  const [connection] = await db
    .select()
    .from(connections)
    .where(and(...lookupConditions))
    .limit(1)

  if (!connection) return null

  const decryptedValue = await decryptObject(connection.value as EncryptedObject, encryptionKey) as ConnectionValue

  if (
    (decryptedValue.type === ConnectionType.OAUTH2 ||
      decryptedValue.type === ConnectionType.CLOUD_OAUTH2 ||
      decryptedValue.type === ConnectionType.PLATFORM_OAUTH2) &&
    isOAuth2TokenExpired(decryptedValue as BaseOAuth2ConnectionValue)
  ) {
    const lockKey = `refresh:${orgId}:${connection.id}`
    const LOCK_TTL_S = 60

    try {
      const refreshedValue = await withLock(cache, lockKey, LOCK_TTL_S, async () => {
        const [freshConnection] = await db
          .select()
          .from(connections)
          .where(and(...lookupConditions))
          .limit(1)

        if (!freshConnection) throw new Error('Connection not found')

        const freshValue = await decryptObject(freshConnection.value as EncryptedObject, encryptionKey) as ConnectionValue

        if (!isOAuth2TokenExpired(freshValue as BaseOAuth2ConnectionValue)) {
          return freshValue
        }

        const newValue = await refreshOAuth2Token(freshValue as unknown as OAuth2ConnectionValue, db, encryptionKey, orgId, connection.integrationName, connection.oauthAppId || undefined)
        const encryptedValue = await encryptObject(newValue, encryptionKey)
        await db
          .update(connections)
          .set({ value: encryptedValue, status: 'ACTIVE', updatedAt: new Date() })
          .where(eq(connections.id, connection.id))

        return newValue
      })

      return {
        ...connection,
        value: refreshedValue as unknown as typeof connection.value,
        status: 'ACTIVE',
      }
    } catch (error) {
      if (error instanceof OAuth2RefreshError && error.isPermanent) {
        await db
          .update(connections)
          .set({ status: 'ERROR', updatedAt: new Date() })
          .where(and(eq(connections.id, connection.id), eq(connections.orgId, orgId)))

        return {
          ...connection,
          value: decryptedValue as unknown as typeof connection.value,
          status: 'ERROR',
        }
      }

      const errMsg = error instanceof Error ? error.message.replace(/[a-zA-Z0-9_-]{20,}/g, '[redacted]') : 'unknown'
      console.error(`[OAuth2] Refresh error: ${errMsg}`)
      return {
        ...connection,
        value: decryptedValue as unknown as typeof connection.value,
      }
    }
  }

  return {
    ...connection,
    value: decryptedValue as unknown as typeof connection.value,
  }
}

// ============================================================================
// CONNECTION STORAGE
// ============================================================================

export async function createConnection(
  db: Database,
  encryptionKey: string,
  params: {
    orgId: string
    workspaceId?: string
    endUserId?: string
    scope?: 'ORGANIZATION' | 'WORKSPACE' | 'USER'
    externalId: string
    displayName: string
    integrationName: string
    integrationVersion?: string
    authMethodKey?: string
    type: ConnectionType
    value: unknown
    metadata?: Record<string, unknown>
    oauthAppId?: string
  }
): Promise<Connection> {
  const encryptedValue = await encryptObject(params.value, encryptionKey)

  const [connection] = await db
    .insert(connections)
    .values({
      orgId: params.orgId,
      workspaceId: params.workspaceId,
      endUserId: params.endUserId,
      scope: params.scope || 'ORGANIZATION',
      externalId: params.externalId,
      displayName: params.displayName,
      integrationName: params.integrationName,
      integrationVersion: params.integrationVersion,
      authMethodKey: params.authMethodKey,
      type: params.type,
      status: 'ACTIVE',
      value: encryptedValue,
      metadata: params.metadata,
      oauthAppId: params.oauthAppId,
    })
    .returning()

  return {
    ...connection,
    value: params.value as unknown as typeof connection.value,
  }
}

/** Best-effort provider revocation after the local deletion transaction commits. */
export async function revokeDeletedWakaTimeConnections(
  db: Database,
  encryptionKey: string,
  deleted: Array<Pick<Connection, 'integrationName' | 'orgId' | 'oauthAppId' | 'value'>>,
): Promise<void> {
  const targets = deleted.filter((connection) => connection.integrationName === 'wakatime')
  if (!targets.length) return
  await Promise.all(targets.map(async (connection) => {
    try {
      const value = await decryptObject(connection.value as EncryptedObject, encryptionKey) as OAuth2ConnectionValue
      if (value.type !== ConnectionType.OAUTH2 || !value.access_token || !value.client_id) return
      const app = await getOAuthApp(db, encryptionKey, 'wakatime', connection.orgId, connection.oauthAppId ?? undefined)
      // Never submit a token using credentials belonging to a different OAuth app.
      if (!app || app.clientId !== value.client_id) return
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3000)
      try {
        const body = new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, token: value.access_token })
        const response = await fetch('https://wakatime.com/oauth/revoke', { method: 'POST', redirect: 'manual', signal: controller.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString() })
        if (!response.ok) console.warn('[WakaTime] Token revocation failed after local deletion')
      } finally { clearTimeout(timer) }
    } catch {
      // Deletion must remain successful even if provider, credentials, or network fail.
      console.warn('[WakaTime] Token revocation failed after local deletion')
    }
  }))
}
