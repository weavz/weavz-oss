import { OPENAI_PUBLIC_PROFILE, OPENAI_PUBLIC_ACCESS_ISSUER, OPENAI_PUBLIC_REFRESH_ISSUER, OPENAI_PUBLIC_REFRESH_PREFIX, OPENAI_PUBLIC_CODE_PREFIX, acceptsMcpRefreshPrefix, isOpenaiPublicResource, openaiPublicResourceUrl, publicOperation, loadPublicServerTools } from '../lib/mcp/public-profile'
import { Hono } from 'hono'
import { endUsers, members, mcpOAuthAuthorizationCodes, mcpOAuthClients, mcpOAuthDeviceCodes, mcpOAuthTokens, mcpServers, mcpServerTools, type McpServer } from '@weavz/core/db'
import { and, eq, gt, isNull, notInArray, sql } from 'drizzle-orm'
import { generateMcpOAuthAccessToken, handleMcpRequest, hashToken, hashMcpOAuthAuthorizationCode, validateMcpAuth, validateMcpAuthByBearer } from '../lib/mcp/protocol'
import { checkRateLimit, checkResourceQuota, incrementUsage, isBillingEnforced, QuotaExceededError, releaseUsage, reserveActionUsageQuota } from '@weavz/core/billing'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import type { AppBindings, AppContext } from './_helpers'
import { requiredParam } from './_helpers'
import { resolveMcpToolInput } from '../lib/mcp/tool-input'
import { allowsOAuth } from '../lib/mcp/auth-mode'
import { recordOperationSpan } from '../lib/observability/spans'
import type { Auth } from '@weavz/core/auth'
import type { Runtime } from '@weavz/core/providers'
import { connectThemeHead, connectThemeToggleScript, connectTopBar, connectTrustFooter } from '../lib/connect/theme'
import {
  ensureMcpConnectorProfile,
  McpWorkspaceAccessError,
  inferMcpConnectorProvider,
  isMcpConnectorResource,
  isMcpConnectorServer,
  listMcpConnectorWorkspaceChoices,
  loadMcpConnectorProfileForWorkspace,
  mcpConnectorResourceUrl,
  type McpConnectorWorkspaceChoice,
} from '../lib/mcp/connector-profile'
import { enqueueBillingLimitWarning } from '../lib/billing/limit-warnings'
import { withEndUserAdmission } from '../lib/end-users/ensure-external'
import { findAuthenticatedWorkspaceEndUser } from '../lib/end-users/authenticated'

import { claimWorkspaceMcpEndpoint } from '../lib/mcp/workspace-server'

const route = new Hono<AppBindings>()
const MCP_DEVICE_CODE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'
const MCP_DEVICE_CODE_EXPIRES_IN_SECONDS = 15 * 60
const MCP_DEVICE_CODE_POLL_INTERVAL_SECONDS = 5
const MCP_DEVICE_USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

// ============================================================================
// HELPERS
// ============================================================================

function mcpResourceUrl(publicUrl: string, serverId?: string, connector = false): string {
  if (connector) return mcpConnectorResourceUrl(publicUrl)
  return serverId ? `${publicUrl}/mcp/srv_${serverId}` : `${publicUrl}/mcp`
}

function mcpOAuthAuthorizationServerMetadata(publicUrl: string) {
  return {
    issuer: publicUrl,
    authorization_endpoint: `${publicUrl}/oauth/authorize`,
    token_endpoint: `${publicUrl}/oauth/token`,
    device_authorization_endpoint: `${publicUrl}/oauth/device/code`,
    registration_endpoint: `${publicUrl}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token', MCP_DEVICE_CODE_GRANT_TYPE],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['mcp:tools', 'mcp:code'],
    token_endpoint_auth_methods_supported: ['none'],
    registration_endpoint_auth_methods_supported: ['none'],
  }
}

function mcpOAuthTokenResourcesForServer(publicUrl: string, server: Pick<McpServer, 'id' | 'settings'>): string[] {
  const resources = isMcpConnectorServer(server)
    ? [mcpResourceUrl(publicUrl, undefined, true), mcpResourceUrl(publicUrl, server.id)]
    : [mcpResourceUrl(publicUrl, server.id)]
  return Array.from(new Set(resources))
}

function isAllowedMcpOAuthTokenResource(
  publicUrl: string,
  server: Pick<McpServer, 'id' | 'settings'>,
  authorizedResource: string | null | undefined,
  requestedResource: string | null | undefined,
): boolean {
  if (!requestedResource) return true
  if (!authorizedResource) return false
  if (requestedResource === authorizedResource) return true
  if (isOpenaiPublicResource(authorizedResource, publicUrl) || isOpenaiPublicResource(requestedResource, publicUrl)) return false
  const allowedResources = mcpOAuthTokenResourcesForServer(publicUrl, server)
  return allowedResources.includes(authorizedResource) && allowedResources.includes(requestedResource)
}

function protectedResourceMetadataUrl(publicUrl: string, serverId?: string, connector = false): string {
  if (connector) return `${publicUrl}/.well-known/oauth-protected-resource/mcp/weavz`
  return serverId
    ? `${publicUrl}/.well-known/oauth-protected-resource/mcp/srv_${serverId}`
    : `${publicUrl}/.well-known/oauth-protected-resource`
}

function oauthChallenge(publicUrl: string, serverId: string, mode?: string | null): string {
  const scope = mode === 'CODE' ? 'mcp:tools mcp:code' : 'mcp:tools'
  return `Bearer resource_metadata="${protectedResourceMetadataUrl(publicUrl, serverId)}", scope="${scope}"`
}

function connectorOAuthChallenge(publicUrl: string): string {
  return `Bearer resource_metadata="${protectedResourceMetadataUrl(publicUrl, undefined, true)}", scope="mcp:tools mcp:code"`
}

function parseServerIdFromResource(resource: string | null | undefined): string | null {
  if (!resource) return null
  try {
    const url = new URL(resource)
    const match = url.pathname.match(/\/mcp\/srv_([0-9a-f-]{36})$/i)
    return match?.[1] || null
  } catch {
    const match = resource.match(/\/mcp\/srv_([0-9a-f-]{36})$/i)
    return match?.[1] || null
  }
}

function publicRequestUrl(publicUrl: string, requestUrl: string): URL {
  const inbound = new URL(requestUrl)
  return new URL(`${inbound.pathname}${inbound.search}`, publicUrl)
}

function safeOAuthAuthorizeReturnUrl(publicUrl: string, value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const candidate = new URL(value, publicUrl)
    const publicOrigin = new URL(publicUrl).origin
    if (candidate.origin !== publicOrigin) return null
    if (candidate.pathname !== '/oauth/authorize' && candidate.pathname !== '/oauth/device') return null
    return candidate.toString()
  } catch {
    return null
  }
}

function mcpOAuthDeviceVerificationUrl(publicUrl: string, userCode?: string): string {
  const url = new URL('/oauth/device', publicUrl)
  if (userCode) url.searchParams.set('user_code', userCode)
  return url.toString()
}

function mcpOAuthLoginUrl(runtime: Runtime, callbackUrl: string | null): string {
  const dashboardUrl = runtime.config.dashboardUrl || runtime.config.publicUrl
  const loginUrl = new URL('/login', dashboardUrl)
  if (callbackUrl) loginUrl.searchParams.set('callbackURL', callbackUrl)
  return loginUrl.toString()
}

function userAccountLabel(user: { email?: string | null; name?: string | null; id?: string | null }): string {
  return user.email || user.name || user.id || 'your Weavz account'
}

async function copyBetterAuthSignOutCookies(c: AppContext, redirect: Response): Promise<void> {
  const runtime = c.get('runtime')
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return

  const signOutUrl = new URL('/api/auth/sign-out', runtime.config.betterAuthUrl || runtime.config.publicUrl)
  const headers = new Headers(c.req.raw.headers)
  headers.set('Content-Type', 'application/json')
  headers.delete('content-length')

  const signOutResponse = await auth.handler(new Request(signOutUrl.toString(), {
    method: 'POST',
    headers,
    body: '{}',
  }))
  const signOutHeaders = signOutResponse.headers as Headers & { getSetCookie?: () => string[] }
  const cookies = typeof signOutHeaders.getSetCookie === 'function'
    ? signOutHeaders.getSetCookie()
    : signOutHeaders.get('set-cookie')
      ? [signOutHeaders.get('set-cookie')!]
      : []
  for (const cookie of cookies) redirect.headers.append('Set-Cookie', cookie)
}

function isAllowedOAuthRedirectUri(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return true
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1')) return true
    if (url.protocol === 'cursor:' && url.hostname === 'anysphere.cursor-mcp' && /^\/oauth(?:\/[^/]+)?\/callback$/.test(url.pathname)) return true
    return false
  } catch {
    return false
  }
}

function oauthRedirectUriPolicyDescription(): string {
  return 'redirect_uris must be HTTPS, localhost HTTP, or a trusted native MCP client callback URL'
}

function safeOAuthRefreshSpanError(): Error {
  return new Error('OAuth refresh failed')
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = `${value.replace(/-/g, '+').replace(/_/g, '/')}${'='.repeat((4 - (value.length % 4)) % 4)}`
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function hmacSha256(secret: string, value: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return base64UrlEncode(new Uint8Array(signature))
}

type OAuthConsentTokenPayload = {
  kind: 'authorize' | 'device'
  sid: string
  uid: string
  rowId?: string
  returnUrl: string
  exp: number
}

function oauthConsentSecret(runtime: Runtime): string {
  return runtime.config.betterAuthSecret || runtime.config.encryptionKey || 'weavz-oauth-consent'
}

async function signOAuthConsentToken(runtime: Runtime, payload: OAuthConsentTokenPayload): Promise<string> {
  const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))
  const signature = await hmacSha256(oauthConsentSecret(runtime), encodedPayload)
  return `${encodedPayload}.${signature}`
}

async function verifyOAuthConsentToken(
  runtime: Runtime,
  token: unknown,
  expected: Omit<OAuthConsentTokenPayload, 'exp'> & { rowId?: string },
): Promise<boolean> {
  if (typeof token !== 'string') return false
  const [payloadPart, signaturePart] = token.split('.')
  if (!payloadPart || !signaturePart) return false
  const expectedSignature = await hmacSha256(oauthConsentSecret(runtime), payloadPart)
  if (signaturePart !== expectedSignature) return false
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as Partial<OAuthConsentTokenPayload>
    return payload.kind === expected.kind
      && payload.sid === expected.sid
      && payload.uid === expected.uid
      && payload.returnUrl === expected.returnUrl
      && (expected.rowId === undefined || payload.rowId === expected.rowId)
      && typeof payload.exp === 'number'
      && payload.exp > Date.now()
  } catch {
    return false
  }
}

function oauthNoStore(c: AppContext): void {
  c.header('Cache-Control', 'no-store')
  c.header('Pragma', 'no-cache')
}

function oauthTokenJson(c: AppContext, body: Record<string, unknown>, status = 200): Response {
  oauthNoStore(c)
  return c.json(body, status as 200)
}

async function pkceS256(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return base64UrlEncode(new Uint8Array(digest))
}

function generateOAuthCode(publicProfile = false): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `${publicProfile ? OPENAI_PUBLIC_CODE_PREFIX : 'mcpc_'}${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

function generateOAuthClientId(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return `mcp_client_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

function generateMcpOAuthRefreshToken(publicProfile = false): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `${publicProfile ? OPENAI_PUBLIC_REFRESH_PREFIX : 'mcpr_'}${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

function generateMcpOAuthDeviceCode(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `wvzd_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

function generateMcpOAuthUserCodePart(length: number): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map(byte => MCP_DEVICE_USER_CODE_ALPHABET[byte % MCP_DEVICE_USER_CODE_ALPHABET.length])
    .join('')
}

function generateMcpOAuthUserCode(): string {
  return `WVZ-${generateMcpOAuthUserCodePart(4)}-${generateMcpOAuthUserCodePart(4)}`
}

function normalizeMcpOAuthUserCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (compact.length === 11 && compact.startsWith('WVZ')) {
    return `WVZ-${compact.slice(3, 7)}-${compact.slice(7, 11)}`
  }
  if (compact.length === 8) {
    return `WVZ-${compact.slice(0, 4)}-${compact.slice(4, 8)}`
  }
  return null
}

async function parseOAuthRequestBody(c: AppContext): Promise<Record<string, unknown>> {
  const contentType = c.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    const json = await c.req.json().catch(() => ({}))
    return isPlainRecord(json) ? json : {}
  }
  const parsed = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
  return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, typeof value === 'string' ? value : '']))
}

function normalizeOAuthStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  if (typeof value === 'string' && value.trim()) return value.split(/\s+/).filter(Boolean)
  return []
}

function normalizeMcpScopes(value: unknown, allowCode: boolean): string[] | null {
  const requested = normalizeOAuthStringArray(value)
  const scopes = requested.length ? requested : ['mcp:tools']
  const allowed = new Set(allowCode ? ['mcp:tools', 'mcp:code'] : ['mcp:tools'])
  return scopes.every(scope => allowed.has(scope)) ? Array.from(new Set(scopes)) : null
}

function normalizeMcpAuthorizeScopes(value: unknown, allowCode: boolean, allowConnectorDownscope: boolean): string[] | null {
  const scopes = normalizeMcpScopes(value, allowCode)
  if (scopes) return scopes
  if (!allowConnectorDownscope || allowCode) return null

  const requested = normalizeOAuthStringArray(value)
  if (!requested.includes('mcp:tools')) return null
  const canDownscope = requested.every(scope => scope === 'mcp:tools' || scope === 'mcp:code')
  return canDownscope ? ['mcp:tools'] : null
}

function isKnownStaticOAuthClientRedirect(clientId: string, redirectUri: string): boolean {
  try {
    const url = new URL(redirectUri)
    const rawClient = clientId.toLowerCase()
    const host = url.hostname.toLowerCase()
    if ((rawClient.includes('claude') || rawClient.includes('anthropic')) && (host === 'claude.ai' || host.endsWith('.claude.ai') || host.endsWith('.anthropic.com'))) {
      return true
    }
    if ((rawClient.includes('openai') || rawClient.includes('chatgpt')) && (host === 'chatgpt.com' || host.endsWith('.chatgpt.com') || host === 'openai.com' || host.endsWith('.openai.com'))) {
      return true
    }
    if ((rawClient.includes('cursor') || rawClient.includes('anysphere')) && url.protocol === 'cursor:' && host === 'anysphere.cursor-mcp') {
      return true
    }
    return false
  } catch {
    return false
  }
}

async function validateOAuthClientRequest(
  db: import('@weavz/core/db').Database,
  clientId: string,
  redirectUri: string,
  requestedScopeParam: string | null,
): Promise<{ ok: true } | { ok: false; title: string; message: string; detail?: string; status: number }> {
  if (isKnownStaticOAuthClientRedirect(clientId, redirectUri)) return { ok: true }

  const [client] = await db.select().from(mcpOAuthClients)
    .where(eq(mcpOAuthClients.clientId, clientId))
    .limit(1)
  const registeredClient = client?.clientId === clientId ? client : null
  if (!registeredClient) {
    return {
      ok: false,
      title: 'MCP client not registered',
      message: 'This MCP client must register before starting OAuth.',
      detail: 'Reconnect the MCP server from your client settings so it can complete dynamic client registration.',
      status: 400,
    }
  }

  const redirectUris = Array.isArray(registeredClient.redirectUris) ? registeredClient.redirectUris : []
  if (!redirectUris.includes(redirectUri)) {
    return {
      ok: false,
      title: 'Redirect URL not registered',
      message: 'This MCP client sent a redirect URL that is not registered for its client_id.',
      detail: 'Reconnect the MCP server from your client settings.',
      status: 400,
    }
  }

  const requestedScopes = normalizeOAuthStringArray(requestedScopeParam)
  const registeredScopes = new Set(Array.isArray(registeredClient.scopes) ? registeredClient.scopes : [])
  if (requestedScopes.some(scope => !registeredScopes.has(scope))) {
    return {
      ok: false,
      title: 'Scope not registered',
      message: 'This MCP client requested a scope that was not registered for its client_id.',
      status: 400,
    }
  }

  return { ok: true }
}

function mcpOAuthResourceKind(publicUrl: string, resource: string | null | undefined): 'none' | 'connector' | 'public_connector' | 'server' | 'other' {
  if (isOpenaiPublicResource(resource, publicUrl)) return 'public_connector'
  if (!resource) return 'none'
  if (isMcpConnectorResource(resource, publicUrl)) return 'connector'
  if (parseServerIdFromResource(resource)) return 'server'
  return 'other'
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

type McpConsentApp = {
  integrationName: string
  displayName: string
  alias?: string | null
  logoUrl?: string | null
}

function mcpOAuthPageStyles(): string {
  return `<style>
body.mcp-auth-page { align-items: center; }
.mcp-card { max-width: 520px; padding-bottom: 24px; }
.mcp-hero { display: flex; flex-direction: column; align-items: center; text-align: center; margin: 6px 0 22px; }
.mcp-icon {
  width: 58px;
  height: 58px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  margin-bottom: 14px;
  background: var(--primary-soft);
  color: var(--primary);
  border: 1px solid color-mix(in oklch, var(--primary) 20%, var(--border));
}
.mcp-icon svg { width: 28px; height: 28px; }
.mcp-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 26px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--card-muted);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 700;
}
.mcp-title { margin: 12px 0 7px; font-size: 23px; font-weight: 780; line-height: 1.12; letter-spacing: 0; }
.mcp-desc { max-width: 420px; font-size: 14px; color: var(--muted-foreground); line-height: 1.55; }
.mcp-panel {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card-muted);
  padding: 14px;
}
.mcp-panel + .mcp-panel { margin-top: 10px; }
.mcp-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.mcp-copy { min-width: 0; }
.mcp-copy strong { display: block; font-size: 13px; font-weight: 720; color: var(--foreground); }
.mcp-copy span {
  display: block;
  margin-top: 3px;
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mcp-logo-stack { display: flex; flex-direction: row-reverse; justify-content: flex-end; padding-right: 8px; flex-shrink: 0; }
.app-logo {
  width: 38px;
  height: 38px;
  margin-right: -8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--card);
  display: grid;
  place-items: center;
  overflow: hidden;
  color: var(--primary);
  font-size: 11px;
  font-weight: 800;
  box-shadow: 0 8px 18px rgb(0 0 0 / 8%);
}
.app-logo img { width: 23px; height: 23px; object-fit: contain; }
.mcp-details { display: grid; grid-template-columns: 1fr; gap: 9px; margin: 10px 0 18px; }
.mcp-detail-row {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  font-size: 13px;
}
.mcp-detail-row span:first-child { color: var(--subtle-foreground); font-weight: 650; }
.mcp-detail-row span:last-child { color: var(--foreground); overflow-wrap: anywhere; }
.mcp-device-code {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 42px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card-muted);
  color: var(--foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0;
}
.mcp-form { display: grid; gap: 10px; }
.mcp-input {
  width: 100%;
  min-height: 42px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  padding: 0 12px;
}
.mcp-input:focus-visible {
  outline: 2px solid color-mix(in oklch, var(--ring) 70%, transparent);
  outline-offset: 2px;
}
.mcp-actions { margin-top: 18px; display: grid; justify-items: stretch; gap: 10px; }
.mcp-actions .btn { margin-top: 0; text-decoration: none; }
.secondary-action {
  display: flex;
  justify-content: center;
  color: var(--muted-foreground);
  font-size: 13px;
  font-weight: 650;
  text-decoration: none;
  transition: color 0.18s;
}
.secondary-action:hover { color: var(--foreground); }
.secondary-action-form { display: grid; justify-items: center; gap: 6px; margin: 0; }
.account-switch-form {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in oklch, var(--primary) 22%, var(--border));
  border-radius: var(--radius);
  background: color-mix(in oklch, var(--primary-soft) 58%, var(--card) 42%);
}
.account-switch-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
  text-align: left;
}
.account-switch-kicker {
  color: var(--subtle-foreground);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.2;
}
.account-switch-email {
  min-width: 0;
  overflow: hidden;
  color: var(--foreground);
  font-size: 13px;
  font-weight: 720;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-switch-button {
  appearance: none;
  flex: 0 0 auto;
  min-height: 34px;
  border: 1px solid color-mix(in oklch, var(--primary) 34%, var(--border));
  border-radius: var(--radius);
  background: color-mix(in oklch, var(--primary-soft) 72%, var(--card) 28%);
  color: var(--primary);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 760;
  padding: 0 12px;
  transition: border-color 0.18s, color 0.18s, background 0.18s, box-shadow 0.18s, transform 0.18s;
}
.account-switch-button:hover {
  border-color: color-mix(in oklch, var(--primary) 44%, var(--border));
  color: var(--primary-foreground);
  background: var(--primary);
  box-shadow: 0 8px 18px color-mix(in oklch, var(--primary) 18%, transparent);
  transform: translateY(-1px);
}
.account-switch-button:focus-visible,
.workspace-choice:focus-visible {
  outline: 2px solid color-mix(in oklch, var(--ring) 70%, transparent);
  outline-offset: 3px;
}
.mcp-error-detail {
  margin-top: 18px;
  padding: 12px 13px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card-muted);
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.45;
}
.mcp-context { margin-top: 12px; display: grid; gap: 4px; color: var(--subtle-foreground); font-size: 12px; line-height: 1.45; }
.workspace-choice-list { display: grid; gap: 9px; margin-top: 12px; }
.workspace-choice {
  display: grid;
  gap: 4px;
  padding: 12px 13px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card-muted);
  text-decoration: none;
  color: var(--foreground);
  transition: border-color 0.18s, transform 0.18s;
}
.workspace-choice:hover {
  border-color: var(--accent);
  transform: translateY(-1px);
}
.workspace-choice-new {
  border-style: dashed;
  background: color-mix(in oklch, var(--card-muted) 84%, var(--primary-soft));
}
.workspace-choice-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.workspace-plus {
  width: 24px;
  height: 24px;
  display: inline-grid;
  place-items: center;
  border-radius: 8px;
  background: var(--primary-soft);
  color: var(--primary);
  flex: 0 0 auto;
}
.workspace-plus svg { width: 15px; height: 15px; }
.workspace-choice strong { font-size: 14px; line-height: 1.2; }
.workspace-choice span { color: var(--muted-foreground); font-size: 12px; line-height: 1.35; }
.workspace-choice .workspace-plus { color: var(--primary); }
@media (max-width: 480px) {
  .mcp-card { max-width: 100%; }
  .mcp-title { font-size: 21px; }
  .mcp-panel-head { align-items: flex-start; }
  .mcp-logo-stack { max-width: 132px; flex-wrap: wrap-reverse; row-gap: 6px; }
  .mcp-detail-row { grid-template-columns: 1fr; gap: 3px; }
  .account-switch-form { align-items: stretch; flex-direction: column; }
  .account-switch-button { width: 100%; }
}
</style>`
}

function mcpOAuthLogoutForm(returnUrl: string, userLabel?: string): string {
  const signedIn = userLabel
    ? `<span class="account-switch-kicker">Signed in as</span><span class="account-switch-email">${escapeHtml(userLabel)}</span>`
    : '<span class="account-switch-email">Current Weavz account</span>'
  return `<form class="account-switch-form" method="post" action="/oauth/authorize/logout">
      <input type="hidden" name="return_url" value="${escapeHtml(returnUrl)}" />
      <div class="account-switch-copy">${signedIn}</div>
      <button class="account-switch-button" type="submit">Use another account</button>
    </form>`
}

function mcpConnectorWorkspaceSelectHtml(params: {
  choices: McpConnectorWorkspaceChoice[]
  continueUrl: string
  redirectHost: string
  userLabel: string
}) {
  const rows = params.choices.map((choice) => {
    const url = new URL(params.continueUrl)
    url.searchParams.set('workspace_id', choice.workspaceId)
    url.searchParams.delete('workspace_action')
    url.searchParams.delete('confirm')
    const orgLabel = choice.orgSlug ? `${choice.orgName} / ${choice.orgSlug}` : choice.orgName
    return `<a class="workspace-choice" href="${escapeHtml(url.toString())}">
      <strong>${escapeHtml(choice.workspaceName)}</strong>
      <span>${escapeHtml(orgLabel)}</span>
    </a>`
  }).join('')
  const newWorkspaceUrl = new URL(params.continueUrl)
  newWorkspaceUrl.searchParams.delete('workspace_id')
  newWorkspaceUrl.searchParams.delete('confirm')
  newWorkspaceUrl.searchParams.set('workspace_action', 'new')
  const startNewRow = `<a class="workspace-choice workspace-choice-new" href="${escapeHtml(newWorkspaceUrl.toString())}">
      <strong class="workspace-choice-title"><span class="workspace-plus" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg></span>Start with a new workspace</strong>
      <span>Weavz will prepare a clean agent workspace for this MCP client.</span>
    </a>`

  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Choose workspace — Weavz')}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card card-wide mcp-card">
    ${connectTopBar()}
    <section class="mcp-hero">
      <div class="mcp-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h18"/></svg>
      </div>
      <span class="mcp-eyebrow">MCP App</span>
      <h1 class="mcp-title">Choose a workspace</h1>
      <p class="mcp-desc">This MCP client will use the workspace you select for tools, Code Mode, Human Gates, and integration connections.</p>
    </section>
    <section class="mcp-panel">
      <div class="mcp-panel-head">
        <div class="mcp-copy">
          <strong>Available Weavz workspaces</strong>
          <span>Client: ${escapeHtml(params.redirectHost)}</span>
        </div>
      </div>
      <div class="workspace-choice-list">${rows}${startNewRow}</div>
    </section>
    <div class="mcp-actions">
      ${mcpOAuthLogoutForm(params.continueUrl, params.userLabel)}
      <a class="secondary-action" href="javascript:window.close()">Cancel</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpOAuthConsentHtml(params: {
  serverName: string
  redirectHost: string
  returnUrl: string
  actionUrl: string
  consentToken: string
  scopes: string[]
  mode: 'TOOLS' | 'CODE'
  apps: McpConsentApp[]
  userLabel: string
}) {
  const appLogos = params.apps.slice(0, 8).map((app) => {
    const initials = app.displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0]?.toUpperCase() || '')
      .join('') || app.integrationName.slice(0, 2).toUpperCase()
    const label = app.alias ? `${app.displayName} as ${app.alias}` : app.displayName
    const logo = app.logoUrl
      ? `<img src="${escapeHtml(app.logoUrl)}" alt="" loading="lazy" />`
      : escapeHtml(initials)
    return `<span class="app-logo" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${logo}</span>`
  }).join('')
  const appSummary = params.apps.length
    ? `${params.apps.slice(0, 3).map(app => app.displayName).join(', ')}${params.apps.length > 3 ? ` and ${params.apps.length - 3} more` : ''}`
    : 'the apps connected to this MCP server'
  const modeLabel = params.mode === 'CODE' ? 'Code mode' : 'Tool mode'
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead(`Authorize ${params.serverName} — Weavz`)}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card card-wide mcp-card">
    ${connectTopBar()}
    <section class="mcp-hero">
      <div class="mcp-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20.1l1.1-1.1"/></svg>
      </div>
      <span class="mcp-eyebrow">${modeLabel}</span>
      <h1 class="mcp-title">Connect ${escapeHtml(params.serverName)}</h1>
      <p class="mcp-desc">This MCP client is requesting access to this workspace as you. Per-user integrations will use your connected accounts.</p>
    </section>
    <section class="mcp-panel">
      <div class="mcp-panel-head">
        <div class="mcp-copy">
          <strong>Apps available to this MCP server</strong>
          <span>${escapeHtml(appSummary)}</span>
        </div>
        <div class="mcp-logo-stack">${appLogos || '<span class="app-logo">W</span>'}</div>
      </div>
    </section>
    <section class="mcp-panel mcp-details">
      <div class="mcp-detail-row"><span>Client</span><span>${escapeHtml(params.redirectHost)}</span></div>
      <div class="mcp-detail-row"><span>Scopes</span><span>${escapeHtml(params.scopes.join(', ') || 'mcp:tools')}</span></div>
    </section>
    <div class="mcp-actions">
      <form method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="btn" type="submit" name="decision" value="approve">Authorize MCP client</button>
      </form>
      <form class="secondary-action-form" method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="secondary-action" type="submit" name="decision" value="deny">Deny request</button>
      </form>
      ${mcpOAuthLogoutForm(params.returnUrl, params.userLabel)}
      <a class="secondary-action" href="javascript:window.close()">Cancel</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpOAuthDeviceEntryHtml(params: {
  actionUrl: string
}) {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Authorize Weavz CLI — Weavz')}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card mcp-card">
    ${connectTopBar()}
    <section class="mcp-hero">
      <div class="mcp-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/><path d="M7 9l5-5 5 5"/><path d="M12 4v12"/></svg>
      </div>
      <span class="mcp-eyebrow">Weavz CLI</span>
      <h1 class="mcp-title">Enter your device code</h1>
      <p class="mcp-desc">Use the code shown in your terminal to finish signing in to the Weavz CLI.</p>
    </section>
    <section class="mcp-panel">
      <form class="mcp-form" method="get" action="${escapeHtml(params.actionUrl)}">
        <input class="mcp-input" name="user_code" placeholder="WVZ-ABCD-EFGH" autocomplete="one-time-code" spellcheck="false" />
        <button class="btn" type="submit">Continue</button>
      </form>
    </section>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpOAuthDeviceConsentHtml(params: {
  userCode: string
  workspaceName: string
  actionUrl: string
  returnUrl: string
  consentToken: string
  scopes: string[]
  userLabel: string
}) {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead('Authorize Weavz CLI — Weavz')}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card card-wide mcp-card">
    ${connectTopBar()}
    <section class="mcp-hero">
      <div class="mcp-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/><path d="M7 9l5-5 5 5"/><path d="M12 4v12"/></svg>
      </div>
      <span class="mcp-eyebrow">Weavz CLI</span>
      <h1 class="mcp-title">Authorize Weavz CLI</h1>
      <p class="mcp-desc">Approve this code only if it matches the code shown by the CLI session you started.</p>
      <div class="mcp-device-code">${escapeHtml(params.userCode)}</div>
    </section>
    <section class="mcp-panel mcp-details">
      <div class="mcp-detail-row"><span>Client</span><span>Weavz CLI</span></div>
      <div class="mcp-detail-row"><span>Workspace</span><span>${escapeHtml(params.workspaceName)}</span></div>
      <div class="mcp-detail-row"><span>Scopes</span><span>${escapeHtml(params.scopes.join(', ') || 'mcp:tools')}</span></div>
    </section>
    <div class="mcp-actions">
      <form method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="btn" type="submit" name="decision" value="approve">Authorize CLI</button>
      </form>
      ${mcpOAuthLogoutForm(params.returnUrl, params.userLabel)}
      <form class="secondary-action-form" method="post" action="${escapeHtml(params.actionUrl)}">
        <input type="hidden" name="return_url" value="${escapeHtml(params.returnUrl)}" />
        <input type="hidden" name="consent_token" value="${escapeHtml(params.consentToken)}" />
        <button class="secondary-action" type="submit" name="decision" value="deny">Deny request</button>
      </form>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpOAuthDeviceResultHtml(params: {
  title: string
  message: string
  userCode?: string
}) {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead(`${params.title} — Weavz`)}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card mcp-card">
    ${connectTopBar()}
    <section class="status">
      <div class="s-icon ok">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      </div>
      <h1 class="s-title">${escapeHtml(params.title)}</h1>
      <p class="s-desc">${escapeHtml(params.message)}</p>
      ${params.userCode ? `<div class="mcp-device-code">${escapeHtml(params.userCode)}</div>` : ''}
    </section>
    <div class="mcp-actions">
      <a class="btn" href="javascript:window.close()">Close window</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpOAuthErrorHtml(params: {
  title: string
  message: string
  detail?: string
  status: number
  serverName?: string
  redirectHost?: string
}) {
  return `<!doctype html>
<html lang="en">
<head>
${connectThemeHead(`${params.title} — Weavz`)}
${mcpOAuthPageStyles()}
</head>
<body class="mcp-auth-page">
  <main class="card mcp-card">
    ${connectTopBar()}
    <section class="status">
      <div class="s-icon err">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 2.4 17.6A2.8 2.8 0 0 0 4.8 22h14.4a2.8 2.8 0 0 0 2.4-4.4L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>
      </div>
      <h1 class="s-title">${escapeHtml(params.title)}</h1>
      <p class="s-desc">${escapeHtml(params.message)}</p>
    </section>
    ${params.detail ? `<div class="mcp-error-detail">${escapeHtml(params.detail)}</div>` : ''}
    ${params.serverName || params.redirectHost ? `<div class="mcp-context">${params.serverName ? `<span>MCP server: ${escapeHtml(params.serverName)}</span>` : ''}${params.redirectHost ? `<span>Client: ${escapeHtml(params.redirectHost)}</span>` : ''}</div>` : ''}
    <div class="mcp-actions">
      <a class="btn" href="javascript:window.close()">Close window</a>
    </div>
    ${connectTrustFooter()}
  </main>
  ${connectThemeToggleScript()}
</body>
</html>`
}

function mcpConnectorQuotaResponse(c: AppContext, error: unknown, redirectHost?: string): Response | null {
  if (error instanceof McpWorkspaceAccessError) return c.html(mcpOAuthErrorHtml({ title: 'MCP Workspace access', message: error.message, redirectHost, status: error.status }), error.status)
  if (!(error instanceof QuotaExceededError)) return null
  return c.html(mcpOAuthErrorHtml({
    title: 'Account limit reached',
    message: `This account has reached its end-user allowance (${error.details.current}/${error.details.limit}).`,
    detail: 'Ask the workspace owner to add capacity or remove an unused end user, then try connecting again.',
    redirectHost, status: 403,
  }), 403)
}

const SELF_PROVISIONED_END_USER_SOURCES = ['mcp_oauth_open', 'mcp_oauth', 'mcp_connector', 'dashboard_self']
function isSelfProvisionedEndUser(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false
  const source = (metadata as Record<string, unknown>).source
  return typeof source === 'string' && SELF_PROVISIONED_END_USER_SOURCES.includes(source)
}

async function resolveMcpOAuthEndUser(
  runtime: Runtime,
  server: typeof mcpServers.$inferSelect,
  user: { id: string; email?: string | null; emailVerified?: boolean; name?: string | null },
): Promise<
  | { endUserId: string }
  | { error: string; status: 403 | 409 }
> {
  if (!server.workspaceId) return { error: 'MCP OAuth requires a workspace-scoped server', status: 409 }
  return withEndUserAdmission(runtime.db, server.orgId, async db => {
    const workspaceId = server.workspaceId!
    const linked = await findAuthenticatedWorkspaceEndUser(db, { orgId: server.orgId, workspaceId, authUserId: user.id })
    // New MCP Workspaces admit authenticated organization members only.
    // Existing endpoint access policies are unchanged by canonical adoption.
    const [membership] = server.allowWorkspaceMembers ? await db.select({ id: members.id }).from(members).where(and(
      eq(members.organizationId, server.orgId), eq(members.userId, user.id),
    )).limit(1) : []
    const restricted = server.endUserAccess === 'restricted' && !membership
    const preaddedSource = notInArray(sql`coalesce(${endUsers.metadata}->>'source', '')`, SELF_PROVISIONED_END_USER_SOURCES)
    if (linked && (!restricted || !isSelfProvisionedEndUser(linked.metadata))) return { endUserId: linked.id }

    // A self-created personal identity must not shadow a separately pre-added
    // identity that was explicitly linked to this authenticated account.
    if (restricted) {
      const [preadded] = await db.select({ id: endUsers.id }).from(endUsers).where(and(
        eq(endUsers.orgId, server.orgId), eq(endUsers.workspaceId, workspaceId), eq(endUsers.authUserId, user.id), preaddedSource,
      )).orderBy(endUsers.createdAt, endUsers.id).limit(1)
      if (preadded) return { endUserId: preadded.id }
    }

    // Preserve the existing explicit email-invitation flow only when the
    // authenticated account has verified that address. Never adopt self-created
    // or foreign-linked rows as invitations to a restricted server.
    if (user.email && user.emailVerified === true) {
      const matches = await db.select({ id: endUsers.id, authUserId: endUsers.authUserId }).from(endUsers).where(and(
        eq(endUsers.orgId, server.orgId), eq(endUsers.workspaceId, workspaceId),
        sql`lower(${endUsers.email}) = lower(${user.email})`, preaddedSource,
      )).limit(2)
      if (matches.length > 1) return { error: 'Multiple end-user invitations match this email. Ask the workspace owner to link the intended record.', status: 409 as const }
      const [byEmail] = matches
      if (byEmail?.authUserId && byEmail.authUserId !== user.id) {
        return { error: 'This email is already linked to a different Weavz user for this workspace.', status: 409 as const }
      }
      if (byEmail) {
        if (!byEmail.authUserId) {
          const [claimed] = await db.update(endUsers).set({ authUserId: user.id, updatedAt: new Date() }).where(and(
            eq(endUsers.id, byEmail.id), eq(endUsers.orgId, server.orgId), eq(endUsers.workspaceId, workspaceId), isNull(endUsers.authUserId),
          )).returning({ id: endUsers.id })
          if (!claimed) return { error: 'This invitation changed during authorization. Start the connection again.', status: 409 as const }
        }
        return { endUserId: byEmail.id }
      }
    }

    if (restricted) return { error: 'This MCP server only allows end users that were pre-added by the workspace owner.', status: 403 as const }
    const quota = await checkResourceQuota(db, runtime.cache, server.orgId, 'endUsers', undefined, { billingEnabled: isBillingEnforced(runtime.config) })
    if (!quota.allowed) throw new QuotaExceededError('endUsers', quota.current, quota.limit, quota.plan)

    const preferredExternalId = ((user.emailVerified && user.email) || `auth_${user.id}`).toLowerCase().slice(0, 255)
    const [reserved] = await db.select({ id: endUsers.id }).from(endUsers).where(and(
      eq(endUsers.orgId, server.orgId), eq(endUsers.workspaceId, workspaceId), eq(endUsers.externalId, preferredExternalId),
    )).limit(1)
    const [created] = await db.insert(endUsers).values({
      orgId: server.orgId, workspaceId,
      externalId: reserved ? `self:${crypto.randomUUID()}` : preferredExternalId,
      authUserId: user.id, displayName: user.name || null, email: user.email || null,
      metadata: { source: 'mcp_oauth_open', firstMcpServerId: server.id },
    }).returning({ id: endUsers.id })

    return { endUserId: created.id }
  })
}

async function loadMcpConsentApps(db: import('@weavz/core/db').Database, mcpServerId: string, publicServer?: McpServer): Promise<McpConsentApp[]> {
  const tools = publicServer ? (await loadPublicServerTools(db, publicServer)).map(tool => ({
    integrationName: tool.integrationName, alias: tool.integrationAlias, actionName: tool.actionName, workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
  })) : await db.select({
    integrationName: mcpServerTools.integrationName,
    alias: mcpServerTools.integrationAlias,
    actionName: mcpServerTools.actionName,
    workspaceIntegrationId: mcpServerTools.sourceWorkspaceIntegrationId,
  }).from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, mcpServerId))
    .limit(80)

  const seen = new Set<string>()
  const unique = tools.filter((tool): tool is { integrationName: string; alias: string; actionName: string; workspaceIntegrationId: string | null } => {
    if (!tool?.integrationName || !tool.alias || (publicServer && !publicOperation(tool.integrationName, tool.actionName))) return false
    const key = tool.workspaceIntegrationId || `${tool.integrationName}:${tool.alias}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 12)

  return Promise.all(unique.map(async (tool) => {
    const metadata = await getIntegrationMetadata(tool.integrationName)
    return {
      integrationName: tool.integrationName,
      displayName: metadata?.displayName || tool.integrationName,
      alias: tool.alias,
      logoUrl: metadata?.logoUrl || null,
    }
  }))
}

/**
 * Resolve auth for a single tool on the fly.
 * Used in cross-isolate fallback when pre-resolved auth cache is unavailable.
 * Mirrors the resolution logic from preResolveAuth in cf-sandbox-executor.ts.
 */
async function resolveAuthForTool(
  runtime: { db: import('@weavz/core/db').Database; config: { encryptionKey: string }; cache?: import('@weavz/core/providers').CacheProvider },
  mcpServer: { orgId: string; workspaceId: string | null; endUserId: string | null },
  tool: { sourceWorkspaceIntegrationId: string | null; connectionId: string | null; integrationName: string; integrationAlias: string },
): Promise<unknown> {
  const { resolveConnection, resolveWorkspaceIntegrationConnection } = await import('@weavz/core/connections')
  const { connections, workspaceIntegrations } = await import('@weavz/core/db')
  const { and, eq } = await import('drizzle-orm')
  const { db, config, cache } = runtime

  try {
    // 1. Workspace integration → strategy-based resolution
    if (tool.sourceWorkspaceIntegrationId && mcpServer.workspaceId) {
      const [pi] = await db
        .select().from(workspaceIntegrations)
        .where(and(
          eq(workspaceIntegrations.id, tool.sourceWorkspaceIntegrationId),
          eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId),
          eq(workspaceIntegrations.integrationName, tool.integrationName),
        ))
        .limit(1)
      if (pi) {
        return await resolveWorkspaceIntegrationConnection(
          db, config.encryptionKey, pi,
          {
            orgId: mcpServer.orgId,
            workspaceId: mcpServer.workspaceId,
            endUserId: mcpServer.endUserId,
            workspaceIntegrationId: pi.id,
          },
          { cache },
        )
      }
    }

    // 2. Direct connectionId
    if (tool.connectionId) {
      const [conn] = await db
        .select().from(connections)
        .where(and(
          eq(connections.id, tool.connectionId),
          eq(connections.orgId, mcpServer.orgId),
          eq(connections.integrationName, tool.integrationName),
        ))
        .limit(1)
      if (conn) {
        if (mcpServer.workspaceId && conn.workspaceId && conn.workspaceId !== mcpServer.workspaceId) {
          throw new Error('Connection scope mismatch')
        }
        if (!mcpServer.workspaceId && conn.workspaceId) {
          throw new Error('Workspace-scoped connection cannot be used by this MCP server')
        }
        if (!mcpServer.endUserId && conn.endUserId) {
          throw new Error('End-user scoped connection cannot be used by this MCP server')
        }
        if (mcpServer.endUserId && conn.endUserId && conn.endUserId !== mcpServer.endUserId) {
          throw new Error('Connection belongs to a different end user')
        }
        return await resolveConnection(db, config.encryptionKey, {
          integrationName: tool.integrationName,
          externalId: conn.externalId,
          authMethodKey: conn.authMethodKey || undefined,
          orgId: mcpServer.orgId,
          workspaceId: mcpServer.workspaceId,
          endUserId: mcpServer.endUserId,
        }, { cache })
      }
    }

    // 3. Cascading resolution fallback
    return await resolveConnection(db, config.encryptionKey, {
      integrationName: tool.integrationName,
      orgId: mcpServer.orgId,
      workspaceId: mcpServer.workspaceId,
      endUserId: mcpServer.endUserId,
    }, { cache })
  } catch {
    return null // Auth may not be required for this tool
  }
}

async function generateSandboxAuthRecoveryMessage(
  runtime: import('@weavz/core/providers').Runtime,
  mcpServer: { orgId: string; workspaceId: string | null; endUserId: string | null },
  tool: { sourceWorkspaceIntegrationId: string | null; integrationName: string; integrationAlias: string },
  message: string,
): Promise<string | null> {
  const { isRecoverableConnectionAuthError, generateAuthErrorMessage } = await import('../lib/mcp/auth-error')
  if (!isRecoverableConnectionAuthError(message)) return null
  const metadata = await getIntegrationMetadata(tool.integrationName)
  return generateAuthErrorMessage(runtime.db, runtime.config.publicUrl, runtime.config.encryptionKey, mcpServer as any, {
    integrationName: tool.integrationName,
    integrationDisplayName: metadata?.displayName || tool.integrationAlias,
    workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
    integrationAlias: tool.integrationAlias,
  })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// ============================================================================
// SANDBOX CALLBACK ENDPOINT — handles weavz.* API calls from CF Sandbox containers
// ============================================================================

route.post('/api/internal/sandbox/callback', async (c: AppContext) => {
  const { getExecution } = await import('../lib/sandbox/callback-registry')
  const { executeIntegrationAction: execAction } = await import('../lib/actions/execute')
  const { scopeResolvedAuthForAction } = await import('../lib/actions/scope-auth')
  const { getIntegrationMetadata: getIntMeta, getIntegrationAction: getIntAct } = await import('@weavz/core/integrations')
  const { evaluateMcpActionApproval } = await import('../lib/mcp/approval-gate')
  const { resolveMcpToolInputContext } = await import('../lib/mcp/tool-input')
  const { validateMcpToolInput, McpToolInputValidationError } = await import('../lib/mcp/input-validation')
  const { buildCodeModeSchemaProbe, validateCodeModeInputProbe, resolveCodeModeProbeTool, CodeModeProbeError } = await import('../lib/mcp/schema-probe')
  const requestRuntime = c.get('runtime')

  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return c.json({ error: 'Missing callback token' }, 401)

  // Try in-memory registry first (fast path — same Worker isolate)
  let ctx = getExecution(token)

  // Fallback: reconstruct context from shared cache (cross-isolate resilience).
  // On CF Workers the sandbox container's HTTP callback may land on a different
  // isolate than the one that registered the token.
  if (!ctx) {
    const runtime = requestRuntime
    const cached = await runtime.cache?.get(`sandbox-cb:${token}`)
    if (!cached) return c.json({ error: 'Invalid or expired callback token' }, 401)

    let cachedContext: {
      mcpServerId: string
      endUserId?: string | null
      source?: string
      mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
      approvedPolicyIds?: string[]
      approvedCodeRunActionGrants?: unknown[]
      approvedCodeRunApprovalId?: string
      codeRunCode?: string
      codeRunApprovalInput?: unknown
    }
    try {
      cachedContext = JSON.parse(cached) as typeof cachedContext
    } catch {
      return c.json({ error: 'Invalid or expired callback token' }, 401)
    }
    const mcpServerId = cachedContext.mcpServerId

    const { mcpServers, mcpServerTools } = await import('@weavz/core/db')
    const { eq } = await import('drizzle-orm')
    const [mcpServer] = await runtime.db
      .select().from(mcpServers)
      .where(eq(mcpServers.id, mcpServerId)).limit(1)
    if (!mcpServer) return c.json({ error: 'Invalid or expired callback token' }, 401)
    if (mcpServer.suspendedAt) return c.json({ error: 'MCP server suspended' }, 403)

    const serverTools = await runtime.db
      .select().from(mcpServerTools)
      .where(eq(mcpServerTools.mcpServerId, mcpServerId))

    // Auth is resolved per-callback below (no pre-resolved cache in cross-isolate path)
    ctx = {
      mcpServer: { ...mcpServer, endUserId: cachedContext.endUserId === undefined ? mcpServer.endUserId : cachedContext.endUserId },
      serverTools,
      authCache: new Map(),
      source: cachedContext.source,
      mcpAuthMethod: cachedContext.mcpAuthMethod,
      approvedPolicyIds: Array.isArray(cachedContext.approvedPolicyIds) ? cachedContext.approvedPolicyIds : undefined,
      approvedCodeRunActionGrants: Array.isArray(cachedContext.approvedCodeRunActionGrants) ? cachedContext.approvedCodeRunActionGrants as any : undefined,
      approvedCodeRunApprovalId: typeof cachedContext.approvedCodeRunApprovalId === 'string' ? cachedContext.approvedCodeRunApprovalId : undefined,
      codeRunCode: typeof cachedContext.codeRunCode === 'string' ? cachedContext.codeRunCode : undefined,
      codeRunApprovalInput: cachedContext.codeRunApprovalInput && typeof cachedContext.codeRunApprovalInput === 'object'
        ? cachedContext.codeRunApprovalInput as any
        : undefined,
      createdAt: Date.now(),
    }
  }

  const body = await c.req.json() as Record<string, unknown>
  const { mcpServer, serverTools, authCache, source, mcpAuthMethod } = ctx
  const approvedPolicyIds = Array.isArray(ctx.approvedPolicyIds) ? ctx.approvedPolicyIds : undefined
  const approvedCodeRunActionGrants = Array.isArray(ctx.approvedCodeRunActionGrants) ? ctx.approvedCodeRunActionGrants : undefined
  const approvedCodeRunApprovalId = typeof ctx.approvedCodeRunApprovalId === 'string' ? ctx.approvedCodeRunApprovalId : undefined
  const codeRunCode = typeof ctx.codeRunCode === 'string' ? ctx.codeRunCode : undefined
  const codeRunApprovalInput = ctx.codeRunApprovalInput && typeof ctx.codeRunApprovalInput === 'object'
    ? ctx.codeRunApprovalInput
    : undefined
  // Runtime providers are request-bound on Cloudflare. Keep callback identity
  // data in the registry/cache, but perform all I/O through this request.
  const runtime = requestRuntime

  if (body.type === 'schema' || body.type === 'validate') {
    const integration = body.integration as string
    const action = body.action as string
    const alias = body.alias as string | undefined

    try {
      let tool
      if (alias) {
        tool = resolveCodeModeProbeTool(serverTools as any, alias, action, alias)
        if (tool.integrationName !== integration) {
          throw new CodeModeProbeError('Integration/alias mismatch', 400)
        }
      } else {
        try {
          tool = resolveCodeModeProbeTool(serverTools as any, integration, action)
        } catch (error: unknown) {
          if (!(error instanceof CodeModeProbeError) || error.status !== 404) {
            throw error
          }
          const candidates = serverTools.filter((t) => t.integrationName === integration && t.actionName === action)
          if (candidates.length === 1) {
            tool = candidates[0]
          } else if (candidates.length > 1) {
            throw new CodeModeProbeError(`Ambiguous tool for ${integration}/${action}. Provide alias.`, 400)
          } else {
            throw error
          }
        }
      }
      const resolveProbeAuth = async () => {
        const cacheKey = tool.sourceWorkspaceIntegrationId || tool.connectionId || `default:${tool.integrationAlias}`
        let auth: unknown = authCache.get(cacheKey) || null
        if (auth === null && authCache.size === 0) {
          auth = await resolveAuthForTool(runtime, mcpServer, tool)
        }
        return auth
      }
      const formatAuthError = (probeTool: typeof tool, message: string) =>
        generateSandboxAuthRecoveryMessage(runtime, mcpServer as any, probeTool as any, message)

      const result = body.type === 'schema'
        ? await buildCodeModeSchemaProbe(
          runtime.db,
          mcpServer as any,
          tool as any,
          isPlainRecord(body.context) ? body.context : {},
          { resolveAuthForTool: resolveProbeAuth, formatAuthError },
        )
        : await validateCodeModeInputProbe(
          runtime.db,
          mcpServer as any,
          tool as any,
          isPlainRecord(body.input) ? body.input : {},
          { resolveAuthForTool: resolveProbeAuth, formatAuthError },
        )

      return c.json({ result })
    } catch (error: unknown) {
      if (error instanceof CodeModeProbeError) {
        return c.json({ error: error.message }, error.status as any)
      }
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: message }, 500)
    }
  }

  // Handle $options resolution
  if (body.type === 'options') {
    const integration = body.integration as string
    const action = body.action as string
    const propName = body.propName as string
    const alias = body.alias as string | undefined
    let tool = alias
      ? serverTools.find((t) => t.integrationAlias === alias && t.actionName === action)
      : undefined

    if (tool && tool.integrationName !== integration) {
      return c.json({ error: 'Integration/alias mismatch' }, 400)
    }

    if (!tool) {
      const candidates = serverTools.filter((t) => t.integrationName === integration && t.actionName === action)
      if (candidates.length === 1) {
        tool = candidates[0]
      } else if (candidates.length > 1) {
        return c.json({ error: `Ambiguous tool for ${integration}/${action}. Provide alias.` }, 400)
      }
    }

    if (!tool) return c.json({ error: `Tool not found: ${(alias || integration)}/${action}` }, 404)

    const rawAction = await getIntAct(integration, action)
    if (!rawAction) return c.json({ error: `Action not found: ${integration}/${action}` }, 404)

    const rawProp = rawAction.props[propName] as Record<string, unknown> | undefined
    if (!rawProp || typeof rawProp.options !== 'function') {
      return c.json({ error: `Property ${propName} has no options function` }, 400)
    }

    let auth = null
    const cacheKey = tool.sourceWorkspaceIntegrationId || tool.connectionId || `default:${tool.integrationAlias}`
    auth = authCache.get(cacheKey) || null

    // Cross-isolate fallback: resolve auth on the fly
    if (auth === null && authCache.size === 0) {
      auth = await resolveAuthForTool(runtime, mcpServer, tool)
    }
    const scopedAuth = scopeResolvedAuthForAction(auth)

    const optionsInput = await resolveMcpToolInput(
      runtime.db,
      mcpServer as any,
      tool as any,
      (body.context as Record<string, unknown>) || {},
    )

    try {
      const result = await (rawProp.options as Function)({ auth: scopedAuth, ...optionsInput }, { searchValue: '' })
      return c.json({ result })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const authMessage = await generateSandboxAuthRecoveryMessage(runtime, mcpServer as any, tool as any, message).catch((err) => {
        console.error('[MCP Auth] Failed to generate sandbox options auth recovery message:', err)
        return null
      })
      return c.json({ error: authMessage || message }, authMessage ? 400 : 500)
    }
  }

  // Handle integration action execution (default type)
  const integration = body.integration as string
  const action = body.action as string
  const input = (body.input as Record<string, unknown>) || {}
  const alias = (body.alias as string) || integration

  if (!integration || !action) return c.json({ error: 'integration and action required' }, 400)

  const tool = serverTools.find((t) => t.integrationAlias === alias && t.actionName === action)
  if (!tool) return c.json({ error: `Tool not found: ${alias}/${action}` }, 404)
  if (tool.integrationName !== integration) return c.json({ error: 'Integration/alias mismatch' }, 400)

  const { isNodeNativeShardIntegration } = await import('../lib/shards/shard-router')
  const { getNativeExecutorBinding, executeViaNativeExecutor, isNativeExecutorActionSupported, shouldRouteActionViaNativeExecutor } = await import('../lib/native-executor/native-executor')

  // Resolve auth from pre-resolved cache or on the fly (cross-isolate fallback)
  const cacheKey = tool.sourceWorkspaceIntegrationId || tool.connectionId || `default:${tool.integrationAlias}`
  let auth: unknown = authCache.get(cacheKey) || null
  if (auth === null && authCache.size === 0) {
    auth = await resolveAuthForTool(runtime, mcpServer, tool)
  }

  // If auth is null and this ACTION requires a connection, provide a portal URL error. Gate on the
  // per-action requireAuth flag, not the integration-level auth type, so mixed built-ins can expose
  // no-auth actions alongside connection-required actions.
  if (auth === null && mcpServer.endUserId) {
    const { toolActionRequiresConnection } = await import('../lib/mcp/protocol')
    if (await toolActionRequiresConnection(tool)) {
      const meta = await getIntMeta(integration)
      const { generateAuthErrorMessage } = await import('../lib/mcp/auth-error')
      const authMsg = await generateAuthErrorMessage(runtime.db, runtime.config.publicUrl, runtime.config.encryptionKey, mcpServer, {
        integrationName: tool.integrationName,
        integrationDisplayName: meta?.displayName,
        workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
        integrationAlias: tool.integrationAlias,
      })
      if (authMsg) return c.json({ error: authMsg }, 400)
    }
  }

  // Merge input defaults
  const inputContext = await resolveMcpToolInputContext(runtime.db, mcpServer as any, tool as any, input)
  const metadata = await getIntMeta(integration)
  try {
    validateMcpToolInput(tool as any, metadata?.actions[action], inputContext.input)
  } catch (error: unknown) {
    if (error instanceof McpToolInputValidationError) {
      return c.json({ error: error.message }, 400)
    }
    throw error
  }
  const approvalResult = await evaluateMcpActionApproval(runtime.db, runtime, mcpServer as any, tool as any, inputContext, {
    source,
    mcpAuthMethod,
    mcpMode: 'CODE',
    approvedPolicyIds,
    approvedCodeRunActionGrants: approvedCodeRunActionGrants as any,
    approvedCodeRunApprovalId,
    codeRunCode,
    codeRunApprovalInput: codeRunApprovalInput as any,
  })
  if (approvalResult) return c.json({ error: approvalResult.content[0]?.text || 'Approval required' }, 409)

  const mergedInput = inputContext.input
  const useNativeExecutor = isNodeNativeShardIntegration(integration)
    || shouldRouteActionViaNativeExecutor(integration, action, mergedInput)
  const nativeExecutor = useNativeExecutor ? getNativeExecutorBinding(runtime) : null
  if (nativeExecutor && !isNativeExecutorActionSupported(integration, action)) {
    return c.json({ error: `Native executor does not support ${integration}/${action} yet` }, 400)
  }

  const shouldBillAction = isBillingEnforced(runtime.config)
    && !(source === 'playground' && !runtime.config.billingCountPlayground)
  let actionUsageReserved = false
  const reserveActionQuota = async (): Promise<Response | null> => {
    if (!shouldBillAction) return null
    const usageQuota = await reserveActionUsageQuota(runtime.db, runtime.cache, mcpServer.orgId, 1, { billingEnabled: true })
    actionUsageReserved = usageQuota.reserved
    enqueueBillingLimitWarning(runtime, {
      orgId: mcpServer.orgId,
      metric: 'actions',
      metricLabel: 'Monthly actions',
      current: usageQuota.current,
      limit: usageQuota.limit,
      planName: usageQuota.plan,
    })
    if (usageQuota.allowed) return null
    return c.json({
      error: `Monthly action limit reached (${usageQuota.current}/${usageQuota.limit} on ${usageQuota.plan} plan). Upgrade at your dashboard billing page.`,
      details: usageQuota,
    }, 403)
  }

  try {
    // Try native sidecar for node-native tools, then local execution, then shard.
    let result

    const { getIntegrationAction: getAction } = await import('@weavz/core/integrations')
    const localAction = nativeExecutor ? null : await getAction(integration, action)

    if (nativeExecutor) {
      const quotaResponse = await reserveActionQuota()
      if (quotaResponse) return quotaResponse

      result = await executeViaNativeExecutor(runtime, nativeExecutor, {
        integrationName: integration,
        actionName: action,
        auth: auth as any,
        input: mergedInput,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        endUserId: mcpServer.endUserId || undefined,
        observability: c.get('observability'),
      })
    } else if (localAction) {
      const quotaResponse = await reserveActionQuota()
      if (quotaResponse) return quotaResponse

      result = await execAction(runtime, {
        integrationName: integration,
        actionName: action,
        auth: auth as any,
        input: mergedInput,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
        endUserId: mcpServer.endUserId || undefined,
        observability: c.get('observability'),
        billingExemptPlayground: ctx.source === 'playground' && ctx.mcpAuthMethod === 'dashboard' && !runtime.config.billingCountPlayground,
      })
    } else {
      const { getShardBinding } = await import('../lib/shards/shard-router')
      const { executeViaShard } = await import('../lib/shards/shard-executor')
      const shardKey = getShardBinding(integration)
      const shardFetcher = shardKey ? runtime.config.shardBindings?.[shardKey] : null

      if (!shardFetcher) {
        return c.json({ error: `Integration '${integration}' is not available for execution` }, 400)
      }

      const quotaResponse = await reserveActionQuota()
      if (quotaResponse) return quotaResponse

      result = await executeViaShard(runtime, shardFetcher, {
        integrationName: integration,
        actionName: action,
        auth: auth as any,
        input: mergedInput,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        endUserId: mcpServer.endUserId || undefined,
        observability: c.get('observability'),
      })
    }

    if (shouldBillAction && !actionUsageReserved) {
      await incrementUsage(runtime.db, mcpServer.orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to increment sandbox callback action executions:', err)
      })
    }

    return c.json({ result: result.output })
  } catch (error: unknown) {
    if (actionUsageReserved) {
      await releaseUsage(runtime.db, mcpServer.orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to release sandbox callback action reservation:', err)
      })
    }
    const message = error instanceof Error ? error.message : String(error)
    const authMessage = await generateSandboxAuthRecoveryMessage(runtime, mcpServer as any, tool as any, message).catch((err) => {
      console.error('[MCP Auth] Failed to generate sandbox action auth recovery message:', err)
      return null
    })
    return c.json({ error: authMessage || message }, authMessage ? 400 : 500)
  }
})

// ============================================================================
// SHARD CALLBACK ENDPOINT — handles token refresh requests from shard workers
// ============================================================================

route.post('/api/internal/shard/callback', async (c: AppContext) => {
  const { getShardCallback } = await import('../lib/shards/callback-registry')
  const { refreshOAuth2Token } = await import('@weavz/core/connections')
  const { encryptObject, decryptObject } = await import('@weavz/core/crypto')
  type EncryptedObject = import('@weavz/core/crypto').EncryptedObject
  const { connections } = await import('@weavz/core/db')
  const { eq, and } = await import('drizzle-orm')
  const { scopeAuthForAction } = await import('../lib/actions/scope-auth')
  const { base64ToBytes, writeExecutionFile } = await import('../lib/files/execution-files')

  const token = c.req.header('Authorization')?.replace('Bearer ', '')
  if (!token) return c.json({ error: 'Missing callback token' }, 401)

  // Try in-memory registry first (fast path — same Worker isolate)
  let ctx = getShardCallback(token)

  // Fallback: reconstruct from shared cache (cross-isolate resilience)
  if (!ctx) {
    const runtime = c.get('runtime')
    const cached = await runtime.cache?.get(`shard-cb:${token}`)
    if (!cached) return c.json({ error: 'Invalid or expired callback token' }, 401)

    let parsed: {
      connectionId: string | null
      orgId: string
      workspaceId?: string | null
      endUserId?: string | null
      integrationName: string
    }
    try {
      parsed = JSON.parse(cached)
    } catch {
      return c.json({ error: 'Invalid or expired callback token' }, 401)
    }

    // Re-fetch and decrypt connection from DB
    let auth = null
    if (parsed.connectionId) {
      const [conn] = await runtime.db
        .select().from(connections)
        .where(and(
          eq(connections.id, parsed.connectionId),
          eq(connections.orgId, parsed.orgId),
        ))
        .limit(1)
      if (conn) {
        const decrypted = await decryptObject(conn.value as EncryptedObject, runtime.config.encryptionKey)
        auth = { ...conn, value: decrypted } as any
      }
    }

    ctx = {
      runtime,
      auth,
      orgId: parsed.orgId,
      workspaceId: parsed.workspaceId || null,
      endUserId: parsed.endUserId || null,
      integrationName: parsed.integrationName,
      createdAt: Date.now(),
    }
  }

  const body = await c.req.json() as {
    type: string
    fileName?: string
    dataBase64?: string
    contentType?: string
  }
  const { runtime, auth, orgId, integrationName } = ctx

  if (body.type === 'file_write') {
    if (!body.fileName || typeof body.fileName !== 'string') {
      return c.json({ error: 'fileName is required' }, 400)
    }
    if (!body.dataBase64 || typeof body.dataBase64 !== 'string') {
      return c.json({ error: 'dataBase64 is required' }, 400)
    }

    try {
      const url = await writeExecutionFile(runtime, {
        orgId,
        workspaceId: ctx.workspaceId || null,
        endUserId: ctx.endUserId || null,
        fileName: body.fileName,
        data: base64ToBytes(body.dataBase64),
        contentType: body.contentType,
      })
      return c.json({ url })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: `File write failed: ${message}` }, 500)
    }
  }

  if (body.type === 'refresh_token') {
    if (!auth?.value) {
      return c.json({ error: 'No connection available for refresh' }, 400)
    }

    const connValue = auth.value as Record<string, unknown>
    const connType = connValue.type as string
    if (connType !== 'OAUTH2' && connType !== 'CLOUD_OAUTH2' && connType !== 'PLATFORM_OAUTH2') {
      return c.json({ error: 'Connection is not OAuth2' }, 400)
    }

    const refreshStartedAt = Date.now()
    try {
      const refreshed = await refreshOAuth2Token(
        connValue as any,
        runtime.db,
        runtime.config.encryptionKey,
        orgId,
        integrationName,
        auth.oauthAppId || undefined,
      )
      recordOperationSpan({
        runtime,
        context: c.get('observability'),
        logger: c.get('logger'),
        name: 'weavz.oauth.refresh',
        startedAt: refreshStartedAt,
        attributes: {
          'org.id': orgId,
          'integration.name': integrationName,
          'connection.id': auth.id,
          'oauth_app.id': auth.oauthAppId,
          'refresh.source': 'shard_callback',
        },
        alwaysExport: true,
      })

      // Persist refreshed token to DB
      if (auth.id) {
        const encrypted = await encryptObject(refreshed, runtime.config.encryptionKey)
        await runtime.db
          .update(connections)
          .set({ value: encrypted, status: 'ACTIVE', updatedAt: new Date() })
          .where(eq(connections.id, auth.id))
      }

      // Return scoped auth (access_token only)
      const scoped = scopeAuthForAction(refreshed as unknown as Record<string, unknown>)
      return c.json({ access_token: scoped.access_token })
    } catch (error: unknown) {
      recordOperationSpan({
        runtime,
        context: c.get('observability'),
        logger: c.get('logger'),
        name: 'weavz.oauth.refresh',
        startedAt: refreshStartedAt,
        attributes: {
          'org.id': orgId,
          'integration.name': integrationName,
          'connection.id': auth.id,
          'oauth_app.id': auth.oauthAppId,
          'refresh.source': 'shard_callback',
        },
        error: safeOAuthRefreshSpanError(),
        alwaysExport: true,
      })
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: `Token refresh failed: ${message}` }, 500)
    }
  }

  return c.json({ error: 'Unknown callback type' }, 400)
})

// ============================================================================
// MCP OAUTH DISCOVERY + AUTHORIZATION
// ============================================================================

route.get('/.well-known/oauth-protected-resource', (c: AppContext) => {
  const publicUrl = c.get('runtime').config.publicUrl
  return c.json({
    resource: mcpResourceUrl(publicUrl),
    authorization_servers: [publicUrl],
    scopes_supported: ['mcp:tools', 'mcp:code'],
    bearer_methods_supported: ['header'],
  })
})

route.get('/.well-known/oauth-protected-resource/mcp/weavz/openai', (c: AppContext) => {
  const publicUrl = c.get('runtime').config.publicUrl
  return c.json({ resource: openaiPublicResourceUrl(publicUrl), authorization_servers: [publicUrl],
    scopes_supported: ['mcp:tools'], bearer_methods_supported: ['header'] })
})

route.get('/.well-known/oauth-protected-resource/mcp/weavz', (c: AppContext) => {
  const publicUrl = c.get('runtime').config.publicUrl
  return c.json({
    resource: mcpResourceUrl(publicUrl, undefined, true),
    authorization_servers: [publicUrl],
    scopes_supported: ['mcp:tools', 'mcp:code'],
    bearer_methods_supported: ['header'],
  })
})

route.get('/.well-known/oauth-protected-resource/mcp/:serverSlug', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const slug = requiredParam(c, 'serverSlug')
  if (!slug.startsWith('srv_')) return c.json({ error: 'Invalid MCP server path' }, 400)
  const serverId = slug.slice(4)
  const [server] = await db.select({
    id: mcpServers.id,
    mode: mcpServers.mode,
    authMode: mcpServers.authMode,
  }).from(mcpServers)
    .where(eq(mcpServers.id, serverId))
    .limit(1)
  if (!server || !allowsOAuth(server.authMode)) return c.json({ error: 'MCP OAuth not available for this server' }, 404)
  return c.json({
    resource: mcpResourceUrl(runtime.config.publicUrl, server.id),
    authorization_servers: [runtime.config.publicUrl],
    scopes_supported: server.mode === 'CODE' ? ['mcp:tools', 'mcp:code'] : ['mcp:tools'],
    bearer_methods_supported: ['header'],
  })
})

route.get('/.well-known/oauth-authorization-server', (c: AppContext) => {
  const publicUrl = c.get('runtime').config.publicUrl
  return c.json(mcpOAuthAuthorizationServerMetadata(publicUrl))
})

route.get('/.well-known/oauth-authorization-server/:resource', (c: AppContext) => {
  if (requiredParam(c, 'resource') !== 'mcp') return c.json({ error: 'Not found' }, 404)
  const publicUrl = c.get('runtime').config.publicUrl
  return c.json(mcpOAuthAuthorizationServerMetadata(publicUrl))
})

route.post('/oauth/register', async (c: AppContext) => {
  const { db } = c.get('runtime')
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>
  const redirectUris = normalizeOAuthStringArray(body.redirect_uris)
  if (redirectUris.length === 0) {
    return c.json({ error: 'invalid_client_metadata', error_description: 'redirect_uris is required' }, 400)
  }
  if (!redirectUris.every(isAllowedOAuthRedirectUri)) {
    return c.json({ error: 'invalid_redirect_uri', error_description: oauthRedirectUriPolicyDescription() }, 400)
  }

  const requestedGrantTypes = normalizeOAuthStringArray(body.grant_types)
  const requestedResponseTypes = normalizeOAuthStringArray(body.response_types)
  const grantTypes = requestedGrantTypes.length ? requestedGrantTypes : ['authorization_code']
  const responseTypes = requestedResponseTypes.length ? requestedResponseTypes : ['code']
  const supportedGrantTypes = new Set(['authorization_code', 'refresh_token'])
  if (!grantTypes.includes('authorization_code') || grantTypes.some(type => !supportedGrantTypes.has(type)) || responseTypes.some(type => type !== 'code')) {
    return c.json({ error: 'invalid_client_metadata', error_description: 'Only authorization_code/code with PKCE is supported' }, 400)
  }

  // Registration without a scope must cover the scopes advertised by the
  // authorization server. Clients such as ChatGPT can register before they
  // discover which resource scopes they will request during authorization.
  const registrationScope = normalizeOAuthStringArray(body.scope).length ? body.scope : 'mcp:tools mcp:code'
  const scopes = normalizeMcpScopes(registrationScope, true)
  if (!scopes) {
    return c.json({ error: 'invalid_client_metadata', error_description: 'Unsupported MCP OAuth scope requested' }, 400)
  }
  const clientId = generateOAuthClientId()
  const clientName = typeof body.client_name === 'string' ? body.client_name : 'MCP client'
  const savedGrantTypes = grantTypes.includes('refresh_token') ? ['authorization_code', 'refresh_token'] : ['authorization_code']
  await db.insert(mcpOAuthClients).values({
    clientId,
    clientName,
    redirectUris,
    grantTypes: savedGrantTypes,
    responseTypes: ['code'],
    scopes,
    tokenEndpointAuthMethod: 'none',
  })
  return c.json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: savedGrantTypes,
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: scopes.join(' '),
  }, 201)
})

route.post('/oauth/device/code', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await parseOAuthRequestBody(c)
  const clientId = typeof body.client_id === 'string' ? body.client_id : ''
  const resource = typeof body.resource === 'string' ? body.resource : ''

  if (clientId !== 'weavz-cli') {
    return c.json({ error: 'invalid_client', error_description: 'Unknown device authorization client.' }, 400)
  }
  if (!isMcpConnectorResource(resource, runtime.config.publicUrl) || resource !== mcpResourceUrl(runtime.config.publicUrl, undefined, true)) {
    return c.json({ error: 'invalid_target', error_description: 'The Weavz CLI can only request the hosted Weavz MCP connector resource.' }, 400)
  }

  const scopes = normalizeMcpScopes(body.scope, true)
  if (!scopes) {
    return c.json({ error: 'invalid_scope', error_description: 'Unsupported MCP OAuth scope requested.' }, 400)
  }

  const deviceCode = generateMcpOAuthDeviceCode()
  const userCode = generateMcpOAuthUserCode()
  const verificationUri = mcpOAuthDeviceVerificationUrl(runtime.config.publicUrl)
  const verificationUriComplete = mcpOAuthDeviceVerificationUrl(runtime.config.publicUrl, userCode)
  const expiresAt = new Date(Date.now() + MCP_DEVICE_CODE_EXPIRES_IN_SECONDS * 1000)

  await db.insert(mcpOAuthDeviceCodes).values({
    deviceCodeHash: await hashToken(deviceCode),
    userCodeHash: await hashToken(userCode),
    clientId,
    resource,
    scopes,
    provider: inferMcpConnectorProvider(null, clientId),
    intervalSeconds: MCP_DEVICE_CODE_POLL_INTERVAL_SECONDS,
    status: 'pending',
    expiresAt,
  })

  return c.json({
    device_code: deviceCode,
    user_code: userCode,
    verification_uri: verificationUri,
    verification_uri_complete: verificationUriComplete,
    expires_in: MCP_DEVICE_CODE_EXPIRES_IN_SECONDS,
    interval: MCP_DEVICE_CODE_POLL_INTERVAL_SECONDS,
  })
})

route.get('/oauth/device', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const url = publicRequestUrl(runtime.config.publicUrl, c.req.raw.url)
  const normalizedUserCode = normalizeMcpOAuthUserCode(url.searchParams.get('user_code'))
  if (!normalizedUserCode) {
    return c.html(mcpOAuthDeviceEntryHtml({ actionUrl: '/oauth/device' }))
  }

  const [deviceCodeRow] = await db.select().from(mcpOAuthDeviceCodes)
    .where(eq(mcpOAuthDeviceCodes.userCodeHash, await hashToken(normalizedUserCode)))
    .limit(1)

  if (!deviceCodeRow) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Device code not found',
      message: 'This Weavz CLI device code is not valid.',
      detail: 'Check the code in your terminal and try again.',
      status: 404,
    }), 404)
  }
  if (deviceCodeRow.expiresAt <= new Date()) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Device code expired',
      message: 'This Weavz CLI login request has expired.',
      detail: 'Run weavz login again to get a new code.',
      status: 400,
    }), 400)
  }
  if (deviceCodeRow.consumedAt || deviceCodeRow.status === 'approved') {
    return c.html(mcpOAuthDeviceResultHtml({
      title: 'CLI already authorized',
      message: 'Return to your terminal to continue.',
      userCode: normalizedUserCode,
    }))
  }
  if (deviceCodeRow.status === 'denied') {
    return c.html(mcpOAuthErrorHtml({
      title: 'CLI login denied',
      message: 'This Weavz CLI login request was denied.',
      status: 400,
    }), 400)
  }

  const auth = c.get('auth') as Auth | undefined
  const session = auth ? await auth.api.getSession({ headers: c.req.raw.headers }) : null
  if (!session) {
    return c.redirect(mcpOAuthLoginUrl(runtime, url.toString()))
  }

  let connectorWorkspaceId = url.searchParams.get('workspace_id')
  let startNewWorkspace = url.searchParams.get('workspace_action') === 'new'
  const connectorWorkspaceAction = url.searchParams.get('workspace_action')
  if (connectorWorkspaceAction && !startNewWorkspace) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Workspace choice not available',
      message: 'This CLI authorization request included an unknown workspace action.',
      detail: 'Return to your terminal and start login again.',
      redirectHost: 'Weavz CLI',
      status: 400,
    }), 400)
  }
  if (connectorWorkspaceId && startNewWorkspace) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Choose one workspace path',
      message: 'This CLI authorization request selected both an existing workspace and a new workspace.',
      detail: 'Choose an existing workspace, or start with a new workspace, then continue.',
      redirectHost: 'Weavz CLI',
      status: 400,
    }), 400)
  }

  const workspaceChoices = await listMcpConnectorWorkspaceChoices(db, session.user.id)
  if (connectorWorkspaceId && !workspaceChoices.some(choice => choice.workspaceId === connectorWorkspaceId)) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Workspace not available',
      message: 'The selected workspace is not available to your Weavz account.',
      detail: 'Choose a workspace you belong to, or ask the workspace owner to invite you.',
      redirectHost: 'Weavz CLI',
      status: 403,
    }), 403)
  }
  if (!connectorWorkspaceId && !startNewWorkspace) {
    if (workspaceChoices.length === 0) {
      startNewWorkspace = true
    } else if (workspaceChoices.length === 1) {
      connectorWorkspaceId = workspaceChoices[0].workspaceId
    } else {
      return c.html(mcpConnectorWorkspaceSelectHtml({
        choices: workspaceChoices,
        continueUrl: url.toString(),
        redirectHost: 'Weavz CLI',
        userLabel: userAccountLabel(session.user),
      }))
    }
  }

  const scopes = Array.isArray(deviceCodeRow.scopes)
    ? deviceCodeRow.scopes.filter((scope): scope is string => typeof scope === 'string')
    : ['mcp:tools']
  const selectedWorkspace = connectorWorkspaceId
    ? workspaceChoices.find(choice => choice.workspaceId === connectorWorkspaceId)
    : null
  const returnUrl = new URL(url)
  returnUrl.searchParams.delete('confirm')
  returnUrl.searchParams.delete('deny')
  if (startNewWorkspace) {
    returnUrl.searchParams.set('workspace_action', 'new')
    returnUrl.searchParams.delete('workspace_id')
  } else if (selectedWorkspace) {
    returnUrl.searchParams.set('workspace_id', selectedWorkspace.workspaceId)
    returnUrl.searchParams.delete('workspace_action')
  }
  const consentToken = await signOAuthConsentToken(runtime, {
    kind: 'device',
    sid: session.session.id,
    uid: session.user.id,
    rowId: deviceCodeRow.id,
    returnUrl: returnUrl.toString(),
    exp: Date.now() + 10 * 60 * 1000,
  })
  return c.html(mcpOAuthDeviceConsentHtml({
    userCode: normalizedUserCode,
    workspaceName: startNewWorkspace ? 'New Weavz Agent Workspace' : selectedWorkspace?.workspaceName || 'Weavz Agent Workspace',
    actionUrl: '/oauth/device',
    returnUrl: returnUrl.toString(),
    consentToken,
    scopes,
    userLabel: userAccountLabel(session.user),
  }))
})

route.post('/oauth/device', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
  const returnUrl = safeOAuthAuthorizeReturnUrl(runtime.config.publicUrl, body.return_url)
  if (!returnUrl) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Invalid authorization request',
      message: 'This CLI authorization request is no longer valid.',
      status: 400,
    }), 400)
  }

  const url = new URL(returnUrl)
  const normalizedUserCode = normalizeMcpOAuthUserCode(url.searchParams.get('user_code'))
  if (!normalizedUserCode) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Device code not found',
      message: 'This Weavz CLI device code is not valid.',
      detail: 'Return to your terminal and start login again.',
      status: 404,
    }), 404)
  }

  const auth = c.get('auth') as Auth | undefined
  const session = auth ? await auth.api.getSession({ headers: c.req.raw.headers }) : null
  if (!session) {
    return c.redirect(mcpOAuthLoginUrl(runtime, returnUrl))
  }

  const [deviceCodeRow] = await db.select().from(mcpOAuthDeviceCodes)
    .where(eq(mcpOAuthDeviceCodes.userCodeHash, await hashToken(normalizedUserCode)))
    .limit(1)
  if (!deviceCodeRow) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Device code not found',
      message: 'This Weavz CLI device code is not valid.',
      status: 404,
    }), 404)
  }
  const validConsent = await verifyOAuthConsentToken(runtime, body.consent_token, {
    kind: 'device',
    sid: session.session.id,
    uid: session.user.id,
    rowId: deviceCodeRow.id,
    returnUrl,
  })
  if (!validConsent) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Authorization expired',
      message: 'This CLI authorization page expired or was changed.',
      detail: 'Return to your terminal and start login again.',
      status: 400,
    }), 400)
  }
  if (deviceCodeRow.expiresAt <= new Date()) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Device code expired',
      message: 'This Weavz CLI login request has expired.',
      detail: 'Run weavz login again to get a new code.',
      status: 400,
    }), 400)
  }
  if (deviceCodeRow.consumedAt || deviceCodeRow.status === 'approved') {
    return c.html(mcpOAuthDeviceResultHtml({
      title: 'CLI already authorized',
      message: 'Return to your terminal to continue.',
      userCode: normalizedUserCode,
    }))
  }

  if (body.decision === 'deny') {
    await db.update(mcpOAuthDeviceCodes)
      .set({ status: 'denied', authUserId: session.user.id, updatedAt: new Date() })
      .where(eq(mcpOAuthDeviceCodes.id, deviceCodeRow.id))
    return c.html(mcpOAuthErrorHtml({
      title: 'CLI login denied',
      message: 'The CLI login request was denied. Return to your terminal to start again if needed.',
      status: 400,
    }), 400)
  }
  if (body.decision !== 'approve') {
    return c.html(mcpOAuthErrorHtml({
      title: 'Authorization not completed',
      message: 'Choose approve or deny to finish this CLI authorization request.',
      status: 400,
    }), 400)
  }

  const connectorWorkspaceId = url.searchParams.get('workspace_id')
  const startNewWorkspace = url.searchParams.get('workspace_action') === 'new'
  if (connectorWorkspaceId && startNewWorkspace) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Choose one workspace path',
      message: 'This CLI authorization request selected both an existing workspace and a new workspace.',
      status: 400,
    }), 400)
  }
  const workspaceChoices = await listMcpConnectorWorkspaceChoices(db, session.user.id)
  if (connectorWorkspaceId && !workspaceChoices.some(choice => choice.workspaceId === connectorWorkspaceId)) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Workspace not available',
      message: 'The selected workspace is not available to your Weavz account.',
      status: 403,
    }), 403)
  }

  let bundle: Awaited<ReturnType<typeof ensureMcpConnectorProfile>>
  try {
    bundle = await ensureMcpConnectorProfile(runtime, {
      provider: 'cli', authUserId: session.user.id, userEmail: session.user.email,
      userName: session.user.name, sessionId: session.session.id, resource: deviceCodeRow.resource,
      workspaceId: startNewWorkspace ? null : connectorWorkspaceId, forceNewWorkspace: startNewWorkspace,
    })
  } catch (error) {
    const quotaResponse = mcpConnectorQuotaResponse(c, error)
    if (quotaResponse) return quotaResponse
    throw error
  }

  await db.update(mcpOAuthDeviceCodes)
    .set({
      status: 'approved',
      orgId: bundle.server.orgId,
      mcpServerId: bundle.server.id,
      workspaceId: bundle.workspace.id,
      endUserId: bundle.endUser.id,
      authUserId: session.user.id,
      approvedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(mcpOAuthDeviceCodes.id, deviceCodeRow.id))

  return c.html(mcpOAuthDeviceResultHtml({
    title: 'CLI authorized',
    message: 'Return to your terminal to continue.',
    userCode: normalizedUserCode,
  }))
})

route.post('/oauth/authorize/logout', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const body = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
  const returnUrl = safeOAuthAuthorizeReturnUrl(runtime.config.publicUrl, body.return_url)
  const redirect = c.redirect(mcpOAuthLoginUrl(runtime, returnUrl), 303)
  await copyBetterAuthSignOutCookies(c, redirect)
  return redirect
})

async function handleOAuthAuthorize(c: AppContext, mode: {
  approved: false
} | {
  approved: true
  returnUrl: string
  consentToken: unknown
  decision: unknown
}): Promise<Response> {
  const runtime = c.get('runtime')
  const { db } = runtime
  const url = mode.approved
    ? new URL(mode.returnUrl)
    : publicRequestUrl(runtime.config.publicUrl, c.req.raw.url)
  const responseType = url.searchParams.get('response_type')
  const clientId = url.searchParams.get('client_id')
  const redirectUri = url.searchParams.get('redirect_uri')
  const codeChallenge = url.searchParams.get('code_challenge')
  const codeChallengeMethod = url.searchParams.get('code_challenge_method') || 'S256'
  const resource = url.searchParams.get('resource')
  const requestedScopeParam = url.searchParams.get('scope')
  const state = url.searchParams.get('state')
  let connectorWorkspaceId = url.searchParams.get('workspace_id')
  const connectorWorkspaceAction = url.searchParams.get('workspace_action')
  const serverId = parseServerIdFromResource(resource)
  const publicConnectorResource = isOpenaiPublicResource(resource, runtime.config.publicUrl)
  const connectorResource = publicConnectorResource || isMcpConnectorResource(resource, runtime.config.publicUrl)
  const expectedResource = publicConnectorResource ? openaiPublicResourceUrl(runtime.config.publicUrl) : connectorResource
    ? mcpResourceUrl(runtime.config.publicUrl, undefined, true)
    : serverId ? mcpResourceUrl(runtime.config.publicUrl, serverId) : null

  if (responseType !== 'code') {
    return c.html(mcpOAuthErrorHtml({
      title: 'Unsupported OAuth request',
      message: 'This MCP client sent an OAuth response type that Weavz does not support.',
      detail: 'Use authorization_code with PKCE.',
      status: 400,
    }), 400)
  }
  if (!clientId) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Missing client identity',
      message: 'This MCP client did not send a client_id.',
      detail: 'Try reconnecting the MCP server from your client settings.',
      status: 400,
    }), 400)
  }
  if (!isAllowedOAuthRedirectUri(redirectUri)) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Redirect URL not allowed',
      message: 'This MCP client sent a redirect URL that Weavz cannot use.',
      detail: oauthRedirectUriPolicyDescription(),
      status: 400,
    }), 400)
  }
  const redirectHost = new URL(redirectUri).host
  if (!resource || (!serverId && !connectorResource)) {
    return c.html(mcpOAuthErrorHtml({
      title: 'MCP server not found',
      message: 'This OAuth request does not point to a valid Weavz MCP server endpoint.',
      redirectHost,
      status: 400,
    }), 400)
  }
  if (resource !== expectedResource) {
    return c.html(mcpOAuthErrorHtml({
      title: 'MCP endpoint mismatch',
      message: 'The requested OAuth resource does not match this Weavz MCP server endpoint.',
      detail: 'Copy the MCP endpoint again from the server setup page and reconnect the client.',
      redirectHost,
      status: 400,
    }), 400)
  }
  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    return c.html(mcpOAuthErrorHtml({
      title: 'PKCE required',
      message: 'This MCP client did not send a valid PKCE challenge.',
      detail: 'Use an MCP client that supports OAuth authorization code with PKCE.',
      redirectHost,
      status: 400,
    }), 400)
  }
  const clientValidation = await validateOAuthClientRequest(db, clientId, redirectUri, requestedScopeParam)
  if (!clientValidation.ok) {
    return c.html(mcpOAuthErrorHtml({
      title: clientValidation.title,
      message: clientValidation.message,
      detail: clientValidation.detail,
      redirectHost,
      status: clientValidation.status,
    }), clientValidation.status as 400)
  }

  let server: typeof mcpServers.$inferSelect | null = null
  if (!connectorResource) {
    const [loadedServer] = await db.select().from(mcpServers)
      .where(eq(mcpServers.id, serverId!))
      .limit(1)
    if (!loadedServer || !loadedServer.workspaceId || !allowsOAuth(loadedServer.authMode)) {
      return c.html(mcpOAuthErrorHtml({
        title: 'OAuth is not enabled',
        message: 'This MCP server is not configured for MCP OAuth.',
        detail: 'Ask the workspace owner to enable OAuth for this MCP server, or use an end-user bearer token when the client cannot complete OAuth.',
        redirectHost,
        status: 404,
      }), 404)
    }
    server = loadedServer
  }

  const auth = c.get('auth') as Auth | undefined
  const session = auth ? await auth.api.getSession({ headers: c.req.raw.headers }) : null
  if (!session) {
    const dashboardUrl = runtime.config.dashboardUrl || runtime.config.publicUrl
    const loginUrl = new URL('/login', dashboardUrl)
    loginUrl.searchParams.set('callbackURL', url.toString())
    return c.redirect(loginUrl.toString())
  }

  const consentReturnUrl = new URL(url)
  consentReturnUrl.searchParams.delete('confirm')
  consentReturnUrl.searchParams.delete('deny')

  if (mode.approved) {
    const validConsent = await verifyOAuthConsentToken(runtime, mode.consentToken, {
      kind: 'authorize',
      sid: session.session.id,
      uid: session.user.id,
      returnUrl: consentReturnUrl.toString(),
    })
    if (!validConsent) {
      return c.html(mcpOAuthErrorHtml({
        title: 'Authorization expired',
        message: 'This OAuth consent page expired or was changed.',
        detail: 'Return to your MCP client and start authorization again.',
        redirectHost,
        status: 400,
      }), 400)
    }
    if (mode.decision === 'deny') {
      // The registered redirect and the session-bound consent token have both
      // been validated above, so the client can safely receive the denial.
      const deniedRedirect = new URL(redirectUri)
      deniedRedirect.searchParams.delete('code')
      deniedRedirect.searchParams.delete('state')
      deniedRedirect.searchParams.set('error', 'access_denied')
      if (state !== null) deniedRedirect.searchParams.set('state', state)
      return c.redirect(deniedRedirect.toString())
    }
    if (mode.decision !== 'approve') {
      return c.html(mcpOAuthErrorHtml({
        title: 'Authorization not completed',
        message: 'Choose approve or deny to finish this MCP authorization request.',
        redirectHost,
        status: 400,
      }), 400)
    }
  }

  let oauthEndUserId = ''
  let consentServerName = 'Weavz Agent MCP'
  let consentMode: 'TOOLS' | 'CODE' = 'CODE'
  let consentApps: McpConsentApp[] = []
  if (connectorResource) {
    const provider = publicConnectorResource ? 'openai_public' : inferMcpConnectorProvider(redirectUri, clientId)
    let startNewWorkspace = connectorWorkspaceAction === 'new'
    if (connectorWorkspaceAction && !startNewWorkspace) {
      return c.html(mcpOAuthErrorHtml({
        title: 'Workspace choice not available',
        message: 'This MCP authorization request included an unknown workspace action.',
        detail: 'Return to your MCP client and start the connector sign-in again.',
        redirectHost,
        status: 400,
      }), 400)
    }
    if (connectorWorkspaceId && startNewWorkspace) {
      return c.html(mcpOAuthErrorHtml({
        title: 'Choose one workspace path',
        message: 'This MCP authorization request selected both an existing workspace and a new workspace.',
        detail: 'Choose an existing workspace, or start with a new workspace, then continue.',
        redirectHost,
        status: 400,
      }), 400)
    }
    const workspaceChoices = await listMcpConnectorWorkspaceChoices(db, session.user.id)
    if (connectorWorkspaceId && !workspaceChoices.some(choice => choice.workspaceId === connectorWorkspaceId)) {
      return c.html(mcpOAuthErrorHtml({
        title: 'Workspace not available',
        message: 'The selected workspace is not available to your Weavz account.',
        detail: 'Choose a workspace you belong to, or ask the workspace owner to invite you.',
        redirectHost,
        status: 403,
      }), 403)
    }
    if (!connectorWorkspaceId && !startNewWorkspace) {
      if (workspaceChoices.length === 0) {
        startNewWorkspace = true
      } else if (workspaceChoices.length === 1) {
        connectorWorkspaceId = workspaceChoices[0].workspaceId
      } else {
        return c.html(mcpConnectorWorkspaceSelectHtml({
          choices: workspaceChoices,
          continueUrl: url.toString(),
          redirectHost,
          userLabel: userAccountLabel(session.user),
        }))
      }
    }

    if (startNewWorkspace) {
      consentReturnUrl.searchParams.set('workspace_action', 'new')
      consentReturnUrl.searchParams.delete('workspace_id')
    } else if (connectorWorkspaceId) {
      consentReturnUrl.searchParams.set('workspace_id', connectorWorkspaceId)
      consentReturnUrl.searchParams.delete('workspace_action')
    }

    if (mode.approved) {
      let bundle: Awaited<ReturnType<typeof ensureMcpConnectorProfile>>
      try {
        bundle = await ensureMcpConnectorProfile(runtime, {
          provider, authUserId: session.user.id, userEmail: session.user.email,
          userName: session.user.name, sessionId: session.session.id, resource,
          workspaceId: startNewWorkspace ? null : connectorWorkspaceId, forceNewWorkspace: startNewWorkspace,
        })
      } catch (error) {
        const quotaResponse = mcpConnectorQuotaResponse(c, error, redirectHost)
        if (quotaResponse) return quotaResponse
        throw error
      }
      server = bundle.server
      oauthEndUserId = bundle.endUser.id
    } else if (connectorWorkspaceId) {
      const existing = await loadMcpConnectorProfileForWorkspace(db, {
        provider,
        authUserId: session.user.id,
        resource,
        workspaceId: connectorWorkspaceId,
      })
      if (existing) {
        server = existing.server
        oauthEndUserId = existing.endUser.id
      } else {
        const [primary] = await db.select().from(mcpServers).where(and(
          eq(mcpServers.workspaceId, connectorWorkspaceId), eq(mcpServers.isCanonical, true),
        )).limit(1)
        server = primary || null
      }
    }
  }
  if (!server && (!connectorResource || mode.approved)) {
    return c.html(mcpOAuthErrorHtml({
      title: 'MCP server not found',
      message: 'This OAuth request could not resolve a Weavz MCP server.',
      redirectHost,
      status: 400,
    }), 400)
  }

  if (server?.suspendedAt) {
    return c.html(mcpOAuthErrorHtml({
      title: 'MCP server suspended',
      message: 'This MCP server is currently suspended and cannot authorize clients.',
      detail: 'Ask the workspace owner to review billing, usage, or server status in Weavz.',
      serverName: server.name,
      redirectHost,
      status: 403,
    }), 403)
  }

  consentServerName = server?.name || consentServerName
  consentMode = publicConnectorResource || server?.mode === 'TOOLS' ? 'TOOLS' : 'CODE'
  if (server) consentApps = await loadMcpConsentApps(db, server.id, publicConnectorResource ? server : undefined)

  const scopeParam = requestedScopeParam || (consentMode === 'CODE' ? 'mcp:tools mcp:code' : 'mcp:tools')
  const scopes = normalizeMcpAuthorizeScopes(
    scopeParam,
    consentMode === 'CODE',
    !publicConnectorResource && connectorResource && consentMode !== 'CODE' && Boolean(requestedScopeParam),
  )
  if (!scopes) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Scope not available',
      message: 'This MCP client requested a scope that this server does not expose.',
      detail: consentMode === 'CODE'
        ? 'Code Mode servers support mcp:tools and mcp:code.'
        : 'Tool Mode servers support mcp:tools.',
      serverName: consentServerName,
      redirectHost,
      status: 400,
    }), 400)
  }

  if (!mode.approved) {
    const consentToken = await signOAuthConsentToken(runtime, {
      kind: 'authorize',
      sid: session.session.id,
      uid: session.user.id,
      returnUrl: consentReturnUrl.toString(),
      exp: Date.now() + 10 * 60 * 1000,
    })
    return c.html(mcpOAuthConsentHtml({
      serverName: consentServerName,
      redirectHost,
      actionUrl: '/oauth/authorize',
      returnUrl: consentReturnUrl.toString(),
      consentToken,
      scopes,
      mode: consentMode,
      apps: consentApps,
      userLabel: userAccountLabel(session.user),
    }))
  }

  if (!server) {
    return c.html(mcpOAuthErrorHtml({
      title: 'MCP server not found',
      message: 'This OAuth request could not resolve a Weavz MCP server.',
      redirectHost,
      status: 400,
    }), 400)
  }
  if (!connectorResource) {
    let endUser: Awaited<ReturnType<typeof resolveMcpOAuthEndUser>>
    try {
      endUser = await resolveMcpOAuthEndUser(runtime, server, {
        id: session.user.id, email: session.user.email,
        emailVerified: session.user.emailVerified, name: session.user.name,
      })
    } catch (error) {
      const quotaResponse = mcpConnectorQuotaResponse(c, error, redirectHost)
      if (quotaResponse) return quotaResponse
      throw error
    }
    if ('error' in endUser) {
      return c.html(mcpOAuthErrorHtml({
        title: endUser.status === 403 ? 'You are not allowed yet' : 'Could not link this account',
        message: endUser.error,
        detail: endUser.status === 403
          ? 'Ask the workspace owner to add your email as an end user, or ask them to switch this MCP server to open end-user joining.'
          : 'Use the Weavz account that owns this end-user email, or ask the workspace owner to update the end-user record.',
        serverName: server.name,
        redirectHost,
        status: endUser.status,
      }), endUser.status)
    }
    oauthEndUserId = endUser.endUserId
  }

  await claimWorkspaceMcpEndpoint(db, server)
  const code = generateOAuthCode(publicConnectorResource)
  await db.insert(mcpOAuthAuthorizationCodes).values({
    orgId: server.orgId,
    mcpServerId: server.id,
    workspaceId: server.workspaceId!,
    endUserId: oauthEndUserId,
    codeHash: await hashMcpOAuthAuthorizationCode(code),
    clientId,
    redirectUri,
    resource,
    codeChallenge,
    codeChallengeMethod,
    scopes,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  })

  const redirect = new URL(redirectUri)
  redirect.searchParams.set('code', code)
  if (state) redirect.searchParams.set('state', state)
  return c.redirect(redirect.toString())
}

route.get('/oauth/authorize', async (c: AppContext) => {
  return handleOAuthAuthorize(c, { approved: false })
})

route.post('/oauth/authorize', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const body = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
  const returnUrl = safeOAuthAuthorizeReturnUrl(runtime.config.publicUrl, body.return_url)
  if (!returnUrl) {
    return c.html(mcpOAuthErrorHtml({
      title: 'Invalid authorization request',
      message: 'This OAuth authorization request is no longer valid.',
      status: 400,
    }), 400)
  }
  return handleOAuthAuthorize(c, {
    approved: true,
    returnUrl,
    consentToken: body.consent_token,
    decision: body.decision,
  })
})

route.post('/oauth/token', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await parseOAuthRequestBody(c)

  const grantType = body.grant_type as string | undefined
  const code = body.code as string | undefined
  const deviceCode = body.device_code as string | undefined
  const redirectUri = body.redirect_uri as string | undefined
  const clientId = body.client_id as string | undefined
  const codeVerifier = body.code_verifier as string | undefined
  const resource = body.resource as string | undefined
  const refreshToken = body.refresh_token as string | undefined

  const rejectToken = (error: 'invalid_request' | 'invalid_grant' | 'invalid_target' | 'unsupported_grant_type' | 'authorization_pending' | 'slow_down' | 'access_denied' | 'expired_token', reason: string, extra?: Record<string, unknown>) => {
    if (error !== 'authorization_pending' && error !== 'slow_down') {
      console.warn('[MCP OAuth] token rejected', JSON.stringify({
        error,
        reason,
        grantType: grantType || null,
        hasCode: Boolean(code),
        hasDeviceCode: Boolean(deviceCode),
        hasRefreshToken: Boolean(refreshToken),
        hasResource: Boolean(resource),
        resourceKind: mcpOAuthResourceKind(runtime.config.publicUrl, resource),
        hasClientId: Boolean(clientId),
        hasRedirectUri: Boolean(redirectUri),
        hasCodeVerifier: Boolean(codeVerifier),
      }))
    }
    return oauthTokenJson(c, { error, ...(extra || {}) }, 400)
  }

  if (grantType === 'refresh_token') {
    if (!refreshToken) return rejectToken('invalid_request', 'missing_refresh_token')
    const [row] = await db.select({
      token: mcpOAuthTokens,
      server: mcpServers,
    }).from(mcpOAuthTokens)
      .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
      .where(and(
        eq(mcpOAuthTokens.tokenHash, await hashToken(refreshToken)),
        isNull(mcpOAuthTokens.revokedAt),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ))
      .limit(1)

    if (!row || !acceptsMcpRefreshPrefix(row.token.issuedBy, refreshToken) || !allowsOAuth(row.server.authMode) || row.server.suspendedAt) {
      return rejectToken('invalid_grant', 'refresh_token_not_found_or_unavailable')
    }
    const publicRefresh = row.token.issuedBy === OPENAI_PUBLIC_REFRESH_ISSUER
    if (row.token.issuedBy?.startsWith('mcp_openai_public_') && !publicRefresh) return rejectToken('invalid_grant', 'unsupported_public_refresh_grant')
    const allowedResources = publicRefresh ? [openaiPublicResourceUrl(runtime.config.publicUrl)]
      : mcpOAuthTokenResourcesForServer(runtime.config.publicUrl, row.server)
    const defaultRefreshResource = allowedResources[0]
    if (resource && !allowedResources.includes(resource)) {
      return rejectToken('invalid_target', 'refresh_resource_mismatch')
    }

    return db.transaction(async (tx) => {
      const claimedAt = new Date()
      const [claimed] = await tx.update(mcpOAuthTokens)
        .set({ revokedAt: claimedAt })
        .where(and(
          eq(mcpOAuthTokens.id, row.token.id),
          isNull(mcpOAuthTokens.revokedAt),
          gt(mcpOAuthTokens.expiresAt, claimedAt),
        ))
        .returning({ id: mcpOAuthTokens.id })
      if (!claimed) return rejectToken('invalid_grant', 'refresh_token_already_used_or_expired')

      const accessToken = generateMcpOAuthAccessToken(publicRefresh ? OPENAI_PUBLIC_PROFILE : undefined)
      const replacementRefreshToken = generateMcpOAuthRefreshToken(publicRefresh)
      const expiresIn = 60 * 60 * 24 * 30
      const identity = {
        orgId: row.token.orgId,
        mcpServerId: row.token.mcpServerId,
        workspaceId: row.token.workspaceId,
        endUserId: row.token.endUserId,
        scopes: row.token.scopes,
      }
      await tx.insert(mcpOAuthTokens).values([
        {
          ...identity,
          tokenHash: await hashToken(accessToken),
          tokenPrefix: accessToken.slice(0, 12),
          issuedBy: publicRefresh ? OPENAI_PUBLIC_ACCESS_ISSUER : 'mcp_oauth_refresh',
          expiresAt: new Date(claimedAt.getTime() + expiresIn * 1000),
        },
        {
          ...identity,
          tokenHash: await hashToken(replacementRefreshToken),
          tokenPrefix: replacementRefreshToken.slice(0, 12),
          issuedBy: publicRefresh ? OPENAI_PUBLIC_REFRESH_ISSUER : 'mcp_oauth_refresh_token',
          // Rotation keeps the original grant's maximum lifetime.
          expiresAt: row.token.expiresAt,
        },
      ])

      return oauthTokenJson(c, {
        access_token: accessToken,
        refresh_token: replacementRefreshToken,
        token_type: 'Bearer',
        expires_in: expiresIn,
        scope: Array.isArray(row.token.scopes) ? (row.token.scopes as string[]).join(' ') : 'mcp:tools',
        resource: resource || defaultRefreshResource,
      })
    })
  }

  if (grantType === MCP_DEVICE_CODE_GRANT_TYPE) {
    if (!deviceCode || !clientId) return rejectToken('invalid_request', 'missing_device_code_params')
    const [row] = await db.select().from(mcpOAuthDeviceCodes)
      .where(eq(mcpOAuthDeviceCodes.deviceCodeHash, await hashToken(deviceCode)))
      .limit(1)

    if (!row || row.clientId !== clientId || !deviceCode.startsWith('wvzd_')) {
      return rejectToken('invalid_grant', 'device_code_not_found')
    }
    if (row.consumedAt) return rejectToken('invalid_grant', 'device_code_already_consumed')
    if (row.expiresAt <= new Date()) return rejectToken('expired_token', 'device_code_expired')
    if (row.status === 'denied') return rejectToken('access_denied', 'device_code_denied')

    const now = new Date()
    const intervalSeconds = Math.max(1, Number(row.intervalSeconds) || MCP_DEVICE_CODE_POLL_INTERVAL_SECONDS)
    if (row.lastPolledAt && now.getTime() - new Date(row.lastPolledAt).getTime() < intervalSeconds * 1000) {
      const nextInterval = intervalSeconds + 5
      await db.update(mcpOAuthDeviceCodes)
        .set({
          intervalSeconds: nextInterval,
          lastPolledAt: now,
          pollCount: sql`${mcpOAuthDeviceCodes.pollCount} + 1`,
          updatedAt: now,
        })
        .where(eq(mcpOAuthDeviceCodes.id, row.id))
      return rejectToken('slow_down', 'device_code_polled_too_quickly', { interval: nextInterval })
    }

    if (row.status !== 'approved') {
      await db.update(mcpOAuthDeviceCodes)
        .set({
          lastPolledAt: now,
          pollCount: sql`${mcpOAuthDeviceCodes.pollCount} + 1`,
          updatedAt: now,
        })
        .where(eq(mcpOAuthDeviceCodes.id, row.id))
      return rejectToken('authorization_pending', 'device_code_pending')
    }

    if (!row.orgId || !row.mcpServerId || !row.workspaceId || !row.endUserId) {
      return rejectToken('invalid_grant', 'device_code_missing_approval_context')
    }
    const [server] = await db.select().from(mcpServers)
      .where(eq(mcpServers.id, row.mcpServerId))
      .limit(1)
    if (!server || !allowsOAuth(server.authMode) || server.suspendedAt || !isMcpConnectorServer(server)) {
      return rejectToken('invalid_grant', 'server_unavailable')
    }
    if (!isAllowedMcpOAuthTokenResource(runtime.config.publicUrl, server, row.resource, resource)) {
      return rejectToken('invalid_target', 'device_code_resource_mismatch')
    }

    const [claimedDeviceCode] = await db.update(mcpOAuthDeviceCodes)
      .set({ consumedAt: now, updatedAt: now })
      .where(and(
        eq(mcpOAuthDeviceCodes.id, row.id),
        eq(mcpOAuthDeviceCodes.status, 'approved'),
        isNull(mcpOAuthDeviceCodes.consumedAt),
        gt(mcpOAuthDeviceCodes.expiresAt, now),
      ))
      .returning({ id: mcpOAuthDeviceCodes.id })
    if (!claimedDeviceCode) return rejectToken('invalid_grant', 'device_code_already_consumed')

    const accessToken = generateMcpOAuthAccessToken()
    const refreshTokenValue = generateMcpOAuthRefreshToken()
    const expiresIn = 60 * 60 * 24 * 30
    const refreshExpiresIn = 60 * 60 * 24 * 180
    await db.insert(mcpOAuthTokens).values({
      orgId: row.orgId,
      mcpServerId: row.mcpServerId,
      workspaceId: row.workspaceId,
      endUserId: row.endUserId,
      tokenHash: await hashToken(accessToken),
      tokenPrefix: accessToken.slice(0, 12),
      scopes: row.scopes,
      issuedBy: 'mcp_oauth_device',
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    })
    await db.insert(mcpOAuthTokens).values({
      orgId: row.orgId,
      mcpServerId: row.mcpServerId,
      workspaceId: row.workspaceId,
      endUserId: row.endUserId,
      tokenHash: await hashToken(refreshTokenValue),
      tokenPrefix: refreshTokenValue.slice(0, 12),
      scopes: row.scopes,
      issuedBy: 'mcp_oauth_device_refresh_token',
      expiresAt: new Date(Date.now() + refreshExpiresIn * 1000),
    })

    return oauthTokenJson(c, {
      access_token: accessToken,
      refresh_token: refreshTokenValue,
      token_type: 'Bearer',
      expires_in: expiresIn,
      scope: Array.isArray(row.scopes) ? (row.scopes as string[]).join(' ') : 'mcp:tools',
      resource: resource || row.resource,
    })
  }

  if (grantType !== 'authorization_code') return rejectToken('unsupported_grant_type', 'unsupported_grant_type')
  if (!code || !redirectUri || !clientId || !codeVerifier) return rejectToken('invalid_request', 'missing_authorization_code_params')

  const [row] = await db.select().from(mcpOAuthAuthorizationCodes)
    .where(and(
      eq(mcpOAuthAuthorizationCodes.codeHash, await hashMcpOAuthAuthorizationCode(code)),
      isNull(mcpOAuthAuthorizationCodes.usedAt),
      gt(mcpOAuthAuthorizationCodes.expiresAt, new Date()),
    ))
    .limit(1)
  if (!row) return rejectToken('invalid_grant', 'authorization_code_not_found_or_used')
  if (code.startsWith(OPENAI_PUBLIC_CODE_PREFIX) !== isOpenaiPublicResource(row.resource, runtime.config.publicUrl)) {
    return rejectToken('invalid_grant', 'authorization_code_profile_mismatch')
  }
  if (row.redirectUri !== redirectUri || row.clientId !== clientId) return rejectToken('invalid_grant', 'client_or_redirect_mismatch')

  const [server] = await db.select().from(mcpServers)
    .where(eq(mcpServers.id, row.mcpServerId))
    .limit(1)
  if (!server || !allowsOAuth(server.authMode) || server.suspendedAt) return rejectToken('invalid_grant', 'server_unavailable')
  if (!isAllowedMcpOAuthTokenResource(runtime.config.publicUrl, server, row.resource, resource)) {
    return rejectToken('invalid_target', 'authorization_code_resource_mismatch')
  }
  if (await pkceS256(codeVerifier) !== row.codeChallenge) return rejectToken('invalid_grant', 'pkce_mismatch')

  const claimedAt = new Date()
  const [claimedCode] = await db.update(mcpOAuthAuthorizationCodes)
    .set({ usedAt: claimedAt })
    .where(and(
      eq(mcpOAuthAuthorizationCodes.id, row.id),
      isNull(mcpOAuthAuthorizationCodes.usedAt),
      gt(mcpOAuthAuthorizationCodes.expiresAt, claimedAt),
    ))
    .returning({ id: mcpOAuthAuthorizationCodes.id })
  if (!claimedCode) return rejectToken('invalid_grant', 'authorization_code_not_found_or_used')

  const publicGrant = isOpenaiPublicResource(row.resource, runtime.config.publicUrl)
  const accessToken = generateMcpOAuthAccessToken(publicGrant ? OPENAI_PUBLIC_PROFILE : undefined)
  const refreshTokenValue = generateMcpOAuthRefreshToken(publicGrant)
  const expiresIn = 60 * 60 * 24 * 30
  const refreshExpiresIn = 60 * 60 * 24 * 180
  await db.insert(mcpOAuthTokens).values({
    orgId: row.orgId,
    mcpServerId: row.mcpServerId,
    workspaceId: row.workspaceId,
    endUserId: row.endUserId,
    tokenHash: await hashToken(accessToken),
    tokenPrefix: accessToken.slice(0, 12),
    scopes: row.scopes,
    issuedBy: isOpenaiPublicResource(row.resource, runtime.config.publicUrl) ? OPENAI_PUBLIC_ACCESS_ISSUER : 'mcp_oauth',
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  })
  await db.insert(mcpOAuthTokens).values({
    orgId: row.orgId,
    mcpServerId: row.mcpServerId,
    workspaceId: row.workspaceId,
    endUserId: row.endUserId,
    tokenHash: await hashToken(refreshTokenValue),
    tokenPrefix: refreshTokenValue.slice(0, 12),
    scopes: row.scopes,
    issuedBy: isOpenaiPublicResource(row.resource, runtime.config.publicUrl) ? OPENAI_PUBLIC_REFRESH_ISSUER : 'mcp_oauth_refresh_token',
    expiresAt: new Date(Date.now() + refreshExpiresIn * 1000),
  })

  return oauthTokenJson(c, {
    access_token: accessToken,
    refresh_token: refreshTokenValue,
    token_type: 'Bearer',
    expires_in: expiresIn,
    scope: Array.isArray(row.scopes) ? (row.scopes as string[]).join(' ') : 'mcp:tools',
    resource: resource || row.resource,
  })
})

// ============================================================================
// MCP PROTOCOL ENDPOINT — Streamable HTTP
// ============================================================================

async function handleConnectorProtocol(c: AppContext, profile?: typeof OPENAI_PUBLIC_PROFILE) {
  const runtime = c.get('runtime')
  const { db } = runtime
  const challenge = profile ? `Bearer resource_metadata="${runtime.config.publicUrl}/.well-known/oauth-protected-resource/mcp/weavz/openai", scope="mcp:tools"` : connectorOAuthChallenge(runtime.config.publicUrl)
  const bearerToken = c.req.header('Authorization')?.replace('Bearer ', '')

  const authResult = await validateMcpAuthByBearer(db, bearerToken, profile)
  if (!authResult) {
    c.header('WWW-Authenticate', challenge)
    return c.json({ error: 'Unauthorized' }, 401)
  }
  const mcpServer = authResult.server
  if (!isMcpConnectorServer(mcpServer)) {
    c.header('WWW-Authenticate', challenge)
    return c.json({ error: 'Unauthorized' }, 401)
  }

  if (runtime.cache && isBillingEnforced(runtime.config)) {
    const { getOrgPlan, getPlanLimits } = await import('@weavz/core/billing')
    const plan = await getOrgPlan(db, runtime.cache, mcpServer.orgId)
    const limits = getPlanLimits(plan)
    const rl = await checkRateLimit(runtime.cache, mcpServer.orgId, limits.rateLimit, runtime.rateLimiter)
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.resetAt - Math.floor(Date.now() / 1000)))
      return c.json({
        jsonrpc: '2.0', id: null,
        error: { code: -32603, message: 'Rate limit exceeded. Try again shortly.' },
      }, 429)
    }
  }

  if (mcpServer.suspendedAt) {
    return c.json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: profile ? 'This MCP workspace is currently unavailable.' : 'This MCP server has been suspended. Upgrade your plan to restore access.' },
    }, 403)
  }

  const body = await c.req.json()
  const response = await handleMcpRequest(db, runtime, mcpServer, body, {
    connectorProfile: profile,
    observability: c.get('observability'),
    logger: c.get('logger'),
    mcpAuthMethod: authResult.authMethod,
    mcpScopes: authResult.scopes,
  })

  if (response === null) return c.body(null, 204)
  return c.json(response)
}

route.post('/mcp/weavz/openai', (c: AppContext) => handleConnectorProtocol(c, OPENAI_PUBLIC_PROFILE))
route.post('/mcp/weavz', (c: AppContext) => handleConnectorProtocol(c))

route.post('/mcp/:serverSlug', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const slug = requiredParam(c, 'serverSlug')
  if (!slug.startsWith('srv_')) return c.json({ error: 'Invalid MCP server path' }, 400)
  const serverId = slug.slice(4)
  const bearerToken = c.req.header('Authorization')?.replace('Bearer ', '')

  const authResult = await validateMcpAuth(db, serverId, bearerToken)
  if (!authResult) {
    const [server] = await db.select({ id: mcpServers.id, authMode: mcpServers.authMode, mode: mcpServers.mode }).from(mcpServers)
      .where(eq(mcpServers.id, serverId))
      .limit(1)
    if (server && allowsOAuth(server.authMode)) c.header('WWW-Authenticate', oauthChallenge(runtime.config.publicUrl, serverId, server.mode))
    return c.json({ error: 'Unauthorized' }, 401)
  }
  const mcpServer = authResult.server

  // Rate limit by orgId (bearer token auth — no requireOrg middleware)
  if (runtime.cache && isBillingEnforced(runtime.config)) {
    const { getOrgPlan, getPlanLimits } = await import('@weavz/core/billing')
    const plan = await getOrgPlan(db, runtime.cache, mcpServer.orgId)
    const limits = getPlanLimits(plan)
    const rl = await checkRateLimit(runtime.cache, mcpServer.orgId, limits.rateLimit, runtime.rateLimiter)
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.resetAt - Math.floor(Date.now() / 1000)))
      return c.json({
        jsonrpc: '2.0', id: null,
        error: { code: -32603, message: 'Rate limit exceeded. Try again shortly.' },
      }, 429)
    }
  }

  if (mcpServer.suspendedAt) {
    return c.json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: 'This MCP server has been suspended. Upgrade your plan to restore access.' },
    }, 403)
  }

  const body = await c.req.json()
  const response = await handleMcpRequest(db, runtime, mcpServer, body, {
    observability: c.get('observability'),
    logger: c.get('logger'),
    mcpAuthMethod: authResult.authMethod,
    mcpScopes: authResult.scopes,
  })

  if (response === null) return c.body(null, 204)
  return c.json(response)
})

export default route
