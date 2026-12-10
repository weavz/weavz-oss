// ============================================================================
// CONNECTION TYPE ENUM
// ============================================================================

export enum ConnectionType {
  OAUTH2 = 'OAUTH2',
  CLOUD_OAUTH2 = 'CLOUD_OAUTH2',
  PLATFORM_OAUTH2 = 'PLATFORM_OAUTH2',
  SECRET_TEXT = 'SECRET_TEXT',
  BASIC_AUTH = 'BASIC_AUTH',
  CUSTOM_AUTH = 'CUSTOM_AUTH',
}

export enum ConnectionStatus {
  ACTIVE = 'ACTIVE',
  ERROR = 'ERROR',
  EXPIRED = 'EXPIRED',
}

// ============================================================================
// OAUTH2 TYPES
// ============================================================================

export enum OAuth2GrantType {
  AUTHORIZATION_CODE = 'authorization_code',
  CLIENT_CREDENTIALS = 'client_credentials',
}

export enum OAuth2AuthorizationMethod {
  HEADER = 'HEADER',
  BODY = 'BODY',
}

export interface BaseOAuth2ConnectionValue {
  access_token: string
  refresh_token?: string
  expires_in?: number
  claimed_at: number
  token_url: string
  scope?: string
  token_type?: string
  data?: Record<string, unknown>
  props?: Record<string, unknown>
}

export interface OAuth2ConnectionValue extends BaseOAuth2ConnectionValue {
  type: ConnectionType.OAUTH2
  client_id: string
  redirect_url: string
  grant_type: OAuth2GrantType
  authorization_method: OAuth2AuthorizationMethod
}

export interface CloudOAuth2ConnectionValue extends BaseOAuth2ConnectionValue {
  type: ConnectionType.CLOUD_OAUTH2
  client_id: string
  authorization_method?: OAuth2AuthorizationMethod
}

export interface PlatformOAuth2ConnectionValue extends BaseOAuth2ConnectionValue {
  type: ConnectionType.PLATFORM_OAUTH2
  client_id: string
  authorization_method?: OAuth2AuthorizationMethod
}

// ============================================================================
// OTHER AUTH TYPES
// ============================================================================

export interface SecretTextConnectionValue {
  type: ConnectionType.SECRET_TEXT
  secret_text: string
}

export interface BasicAuthConnectionValue {
  type: ConnectionType.BASIC_AUTH
  username: string
  password: string
}

export interface CustomAuthConnectionValue {
  type: ConnectionType.CUSTOM_AUTH
  props: Record<string, unknown>
}

// ============================================================================
// UNION TYPE
// ============================================================================

export type ConnectionValue =
  | OAuth2ConnectionValue
  | CloudOAuth2ConnectionValue
  | PlatformOAuth2ConnectionValue
  | SecretTextConnectionValue
  | BasicAuthConnectionValue
  | CustomAuthConnectionValue

// ============================================================================
// REQUEST TYPES
// ============================================================================

export interface OAuth2AuthorizeParams {
  integrationName: string
  connectionName: string
  redirectUrl: string
  scope?: string[]
  state?: string
  codeChallenge?: string
  codeChallengeMethod?: 'S256' | 'plain'
  extraParams?: Record<string, string>
  props?: Record<string, unknown>
}

export interface OAuth2ClaimParams {
  integrationName: string
  code: string
  redirectUrl: string
  codeVerifier?: string
  grantType?: OAuth2GrantType
  scope?: string
  props?: Record<string, unknown>
}

export interface OAuth2RefreshParams {
  connectionId: string
}

// ============================================================================
// RESPONSE TYPES
// ============================================================================

export interface OAuth2AuthorizeResponse {
  authorizationUrl: string
  state: string
  codeVerifier?: string
}

export interface ConnectionResult {
  id: string
  externalId: string
  displayName: string
  integrationName: string
  type: ConnectionType
  status: ConnectionStatus
  createdAt: Date
}

// ============================================================================
// INTEGRATION AUTH CONFIGURATION
// ============================================================================

export interface IntegrationOAuth2Config {
  authUrl: string
  tokenUrl: string
  scope: string[]
  pkce?: boolean
  pkceMethod?: 'S256' | 'plain'
  authorizationMethod?: OAuth2AuthorizationMethod
  grantType?: OAuth2GrantType
  prompt?: 'none' | 'consent' | 'login' | 'omit'
  extra?: Record<string, string>
}

export enum IntegrationAuthType {
  OAUTH2 = 'OAUTH2',
  SECRET_TEXT = 'SECRET_TEXT',
  BASIC_AUTH = 'BASIC_AUTH',
  CUSTOM_AUTH = 'CUSTOM_AUTH',
  NONE = 'NONE',
}

export type OAuthAppMode = 'weavz_managed' | 'custom'

export interface IntegrationAuthConfig {
  type: IntegrationAuthType
  displayName: string
  description?: string
  required: boolean
  oauth2?: IntegrationOAuth2Config
  props?: Record<string, unknown>
  validate?: boolean
}

export interface IntegrationAuthOption extends IntegrationAuthConfig {
  key: string
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

export function isOAuth2Connection(
  value: ConnectionValue
): value is OAuth2ConnectionValue | CloudOAuth2ConnectionValue | PlatformOAuth2ConnectionValue {
  return (
    value.type === ConnectionType.OAUTH2 ||
    value.type === ConnectionType.CLOUD_OAUTH2 ||
    value.type === ConnectionType.PLATFORM_OAUTH2
  )
}

export function isOAuth2ConnectionType(type: string | null | undefined): boolean {
  return type === ConnectionType.OAUTH2 ||
    type === ConnectionType.CLOUD_OAUTH2 ||
    type === ConnectionType.PLATFORM_OAUTH2
}

export function isOAuth2IntegrationAuthType(type: string | null | undefined): boolean {
  return typeof type === 'string' && type.includes('OAUTH2')
}

export function authMethodKeyForAuthType(type: string | null | undefined): string {
  if (!type || type === IntegrationAuthType.NONE) return 'none'
  if (isOAuth2IntegrationAuthType(type)) return 'oauth2'
  if (type === IntegrationAuthType.SECRET_TEXT) return 'api_key'
  if (type === IntegrationAuthType.BASIC_AUTH) return 'basic_auth'
  if (type === IntegrationAuthType.CUSTOM_AUTH) return 'custom_auth'
  return type.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'custom_auth'
}

export function authMethodKeyForConnectionType(type: string | null | undefined): string {
  if (!type) return 'none'
  if (isOAuth2ConnectionType(type)) return 'oauth2'
  if (type === ConnectionType.SECRET_TEXT) return 'api_key'
  if (type === ConnectionType.BASIC_AUTH) return 'basic_auth'
  if (type === ConnectionType.CUSTOM_AUTH) return 'custom_auth'
  return type.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'custom_auth'
}

export function connectionTypeMatchesAuthMethod(
  connectionType: string | null | undefined,
  authOption: { type: string; key?: string } | null | undefined,
): boolean {
  if (!authOption || authOption.type === IntegrationAuthType.NONE) return !connectionType
  if (isOAuth2IntegrationAuthType(authOption.type)) return isOAuth2ConnectionType(connectionType)
  return authMethodKeyForConnectionType(connectionType) === (authOption.key || authMethodKeyForAuthType(authOption.type))
}

export function isOAuth2TokenExpired(value: BaseOAuth2ConnectionValue): boolean {
  if (value.expires_in === undefined || value.expires_in === null || !value.claimed_at) {
    return false
  }
  const REFRESH_THRESHOLD_SECONDS = 15 * 60
  const now = Math.floor(Date.now() / 1000)
  const expiresAt = value.claimed_at + value.expires_in
  return now + REFRESH_THRESHOLD_SECONDS >= expiresAt
}

export function sanitizeOAuth2Connection(
  value: OAuth2ConnectionValue | CloudOAuth2ConnectionValue | PlatformOAuth2ConnectionValue
): Partial<typeof value> {
  const sanitized = { ...value }
  if (sanitized.refresh_token) {
    sanitized.refresh_token = '(REDACTED)'
  }
  return sanitized
}

export function formatBasicAuthHeader(username: string, password: string): string {
  const credentials = btoa(`${username}:${password}`)
  return `Basic ${credentials}`
}
