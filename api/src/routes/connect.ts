import { Hono } from 'hono'
import { z } from 'zod'
import { requireOrgScope } from '@weavz/core/auth'
import { connections, workspaceIntegrations, type Database } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { getIntegrationMetadata, getIntegrationAuthConfig, getIntegrationAuthProps, getIntegrationAuthOptions } from '@weavz/core/integrations'
import { encryptObject, decryptObject, type EncryptedObject } from '@weavz/core/crypto'
import {
  generateAuthorizationUrl,
  claimOAuth2Token,
  createConnection,
  createConnectSession,
  getConnectSessionByToken,
  getConnectSessionByTokenForPoll,
  getConnectSessionById,
  getConnectSessionByOAuthState,
  updateConnectSession,
  completeConnectSession,
  failConnectSession,
  cleanupExpiredSessions,
} from '@weavz/core/connections'
import { authMethodKeyForConnectionType, ConnectionType, isOAuth2IntegrationAuthType, OAuth2GrantType, type IntegrationOAuth2Config, type OAuthAppMode } from '@weavz/core/types'
import { renderConnectPage, renderOAuthCallbackPage } from '../lib/connect/page'
import { getOAuthAppPolicy, resolveOAuthAppIdForConnect, type OAuthAppResolutionError } from '../lib/connect/oauth-app-policy'
import { connectTokenSchema } from '../schemas/connect'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { ensureExternalEndUser } from '../lib/end-users/ensure-external'
import { requireSessionConnectionWrite } from '../lib/connections/session-authority'
import { syncWorkspaceIntegrationToServers } from '../lib/workspace-sync'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, isUniqueViolation, requiredParam, requiredUuidParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

type ConnectionScopeValue = 'ORGANIZATION' | 'WORKSPACE' | 'USER'

type ConnectSessionConnectionFields = {
  id: string
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  scope?: string | null
  externalId: string
  connectionName: string
  integrationName: string
  authMethodKey?: string | null
  oauthAppId?: string | null
}

type OAuthConnectSessionFields = Pick<ConnectSessionConnectionFields, 'id' | 'orgId' | 'integrationName' | 'connectionName' | 'oauthAppId'>

type OAuthConnectState = {
  codeVerifier?: string
  props?: Record<string, unknown>
}

type AuthPropsConfig = {
  props?: Record<string, unknown> | null
}

async function requireConnectWorkspaceAccess(c: AppContext, workspaceId: string): Promise<Response | null> {
  const orgId = c.get('orgId')
  const { db } = c.get('runtime')
  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  return null
}

function oauthResolutionErrorResponse(c: AppContext, error: OAuthAppResolutionError): Response {
  return errorResponse(c, error.status, error.error, error.code, error.details)
}

function providerOAuthErrorMessage(error: string, description?: string | null): string {
  const raw = `${error} ${description || ''}`.toLowerCase()
  if (raw.includes('access_denied') || raw.includes('denied') || raw.includes('cancel')) {
    return 'Authorization was cancelled or denied by the provider.'
  }
  return 'OAuth authorization failed. Please try again.'
}

function connectCreationErrorMessage(error: unknown): string {
  if (isUniqueViolation(error)) {
    return 'A connection with this external ID already exists for this integration.'
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/oauth|authorization|token|grant/i.test(message)) {
    return 'OAuth authorization failed. Please try again.'
  }
  return 'Connection could not be created. Please try again.'
}

async function findExistingSessionConnection(db: Database, session: {
  orgId: string
  integrationName: string
  externalId: string
  authMethodKey?: string | null
}) {
  const conditions = [
    eq(connections.orgId, session.orgId),
    eq(connections.integrationName, session.integrationName),
    eq(connections.externalId, session.externalId),
  ]
  if (session.authMethodKey) conditions.push(eq(connections.authMethodKey, session.authMethodKey))

  const [connection] = await db
    .select()
    .from(connections)
    .where(and(...conditions))
    .limit(1)
  return connection || null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeSubmittedProps(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function hasAuthProps(authConfig: { props?: Record<string, unknown> | null }): boolean {
  return !!authConfig.props && Object.keys(authConfig.props).length > 0
}

function hasSubmittedProps(props: Record<string, unknown> | undefined): props is Record<string, unknown> {
  return !!props && Object.keys(props).length > 0
}

function isOAuth2AuthConfig(authConfig: { type: string; oauth2?: unknown }): boolean {
  return authConfig.type.includes('OAUTH2') && !!authConfig.oauth2
}

function isClientCredentialsOAuth(oauth2: IntegrationOAuth2Config | undefined): boolean {
  return oauth2?.grantType === OAuth2GrantType.CLIENT_CREDENTIALS
}

async function resolveConnectAuthSelection(c: AppContext, params: {
  integrationName: string
  workspaceId: string
  workspaceIntegrationId?: string
  authMethodKey?: string
  oauthAppMode?: OAuthAppMode
  oauthAppId?: string
}): Promise<
  | {
    ok: true
    integrationName: string
    workspaceIntegrationId?: string
    authMethodKey: string
    authConfig: NonNullable<Awaited<ReturnType<typeof getIntegrationAuthConfig>>>
    oauthAppMode?: OAuthAppMode
    oauthAppId?: string
  }
  | { ok: false; response: Response }
> {
  const runtime = c.get('runtime')
  const orgId = c.get('orgId')

  let integrationName = params.integrationName
  let authMethodKey = params.authMethodKey
  let oauthAppMode = params.oauthAppMode
  let oauthAppId = params.oauthAppId

  if (params.workspaceIntegrationId) {
    const [wi] = await runtime.db.select().from(workspaceIntegrations)
      .where(and(eq(workspaceIntegrations.id, params.workspaceIntegrationId), eq(workspaceIntegrations.workspaceId, params.workspaceId)))
      .limit(1)
    if (!wi) return { ok: false, response: errorResponse(c, 404, 'Workspace integration not found', 'WORKSPACE_INTEGRATION_NOT_FOUND') }
    if (params.integrationName && params.integrationName !== wi.integrationName) {
      return { ok: false, response: errorResponse(c, 400, 'integrationName does not match workspaceIntegrationId', 'INTEGRATION_MISMATCH') }
    }
    integrationName = wi.integrationName
    authMethodKey = wi.authMethodKey || authMethodKey
    oauthAppMode = (wi.oauthAppMode as OAuthAppMode | null) || oauthAppMode
    oauthAppId = wi.oauthAppId || oauthAppId
  }

  const authOptions = (await getIntegrationAuthOptions(integrationName)).filter(option => option.type !== 'NONE')
  if (authOptions.length === 0) {
    return { ok: false, response: errorResponse(c, 404, `Integration not found or does not use connections: ${integrationName}`, 'INTEGRATION_NOT_FOUND') }
  }
  if (authOptions.length > 1 && !authMethodKey) {
    return { ok: false, response: errorResponse(c, 400, 'authMethodKey is required when an integration has multiple auth methods', 'AUTH_METHOD_REQUIRED') }
  }

  const authConfig = authMethodKey
    ? authOptions.find(option => option.key === authMethodKey)
    : authOptions[0]
  if (!authConfig) {
    return { ok: false, response: errorResponse(c, 400, `Unknown authMethodKey '${authMethodKey}' for '${integrationName}'`, 'INVALID_AUTH_METHOD') }
  }

  if (!isOAuth2IntegrationAuthType(authConfig.type)) {
    if (oauthAppMode || oauthAppId) {
      return { ok: false, response: errorResponse(c, 400, 'oauthAppMode and oauthAppId can only be used with OAuth auth methods', 'INVALID_OAUTH_APP') }
    }
    return {
      ok: true,
      integrationName,
      workspaceIntegrationId: params.workspaceIntegrationId,
      authMethodKey: authConfig.key,
      authConfig,
    }
  }

  const resolvedMode: OAuthAppMode = oauthAppId ? 'custom' : (oauthAppMode || 'weavz_managed')
  const appResolution = await resolveOAuthAppIdForConnect(runtime, orgId, integrationName, resolvedMode, oauthAppId)
  if ('error' in appResolution) return { ok: false, response: oauthResolutionErrorResponse(c, appResolution.error) }

  return {
    ok: true,
    integrationName,
    workspaceIntegrationId: params.workspaceIntegrationId,
    authMethodKey: authConfig.key,
    authConfig,
    oauthAppMode: resolvedMode,
    oauthAppId: appResolution.oauthAppId,
  }
}

function propDefaultValue(serializedProp: unknown): unknown {
  if (!isRecord(serializedProp) || !Object.prototype.hasOwnProperty.call(serializedProp, 'defaultValue')) return undefined
  return serializedProp.defaultValue
}

function propIsMissing(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
}

function propOptions(serializedProp: unknown): Set<string> | undefined {
  if (!isRecord(serializedProp)) return undefined
  const options = serializedProp.options
  if (!isRecord(options) || !Array.isArray(options.options)) return undefined
  return new Set(options.options
    .map((option) => isRecord(option) ? option.value : undefined)
    .filter((value): value is string | number | boolean => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .map(value => String(value)))
}

function normalizeAuthPropsForSubmit(
  authConfig: AuthPropsConfig,
  submitted: unknown,
): { props?: Record<string, unknown>; error?: string } {
  const authProps = authConfig.props ?? {}
  const submittedProps = normalizeSubmittedProps(submitted)
  const props = submittedProps ? { ...submittedProps } : {}

  for (const [key, serializedProp] of Object.entries(authProps)) {
    const defaultValue = propDefaultValue(serializedProp)
    if (propIsMissing(props[key]) && defaultValue !== undefined) props[key] = defaultValue
  }

  for (const [key, serializedProp] of Object.entries(authProps)) {
    const label = isRecord(serializedProp) && typeof serializedProp.displayName === 'string' ? serializedProp.displayName : key
    const required = isRecord(serializedProp) && serializedProp.required === true
    if (required && propIsMissing(props[key])) return { error: `${label} is required.` }

    const type = isRecord(serializedProp) && typeof serializedProp.type === 'string' ? serializedProp.type : ''
    if ((type === 'STATIC_DROPDOWN' || type === 'STATIC_MULTI_SELECT_DROPDOWN') && !propIsMissing(props[key])) {
      const allowed = propOptions(serializedProp)
      if (allowed) {
        const values = Array.isArray(props[key]) ? props[key] : [props[key]]
        const invalid = values.some(value => !allowed.has(String(value)))
        if (invalid) return { error: `${label} must be one of the allowed options.` }
      }
    }
  }

  return { props: Object.keys(props).length > 0 ? props : undefined }
}

// The connect_sessions.codeVerifier column stores transient OAuth callback state.
// Older sessions contain an encrypted verifier string; sessions with auth props contain this envelope.
async function encryptOAuthConnectState(
  codeVerifier: string | undefined,
  props: Record<string, unknown> | undefined,
  encryptionKey: string,
): Promise<string | null> {
  if (!hasSubmittedProps(props)) {
    return codeVerifier ? JSON.stringify(await encryptObject(codeVerifier, encryptionKey)) : null
  }

  return JSON.stringify(await encryptObject({ codeVerifier, props }, encryptionKey))
}

async function decryptOAuthConnectState(
  encryptedState: string | null | undefined,
  encryptionKey: string,
): Promise<OAuthConnectState> {
  if (!encryptedState) return {}

  const encrypted = JSON.parse(encryptedState) as EncryptedObject
  const decrypted = await decryptObject<unknown>(encrypted, encryptionKey)
  if (typeof decrypted === 'string') return { codeVerifier: decrypted }
  if (!isRecord(decrypted)) return {}

  return {
    codeVerifier: typeof decrypted.codeVerifier === 'string' ? decrypted.codeVerifier : undefined,
    props: isRecord(decrypted.props) ? decrypted.props : undefined,
  }
}

async function startOAuthConnectSession(
  db: Database,
  encryptionKey: string,
  publicUrl: string,
  session: OAuthConnectSessionFields,
  oauth2: IntegrationOAuth2Config,
  props?: Record<string, unknown>,
): Promise<string> {
  const redirectUrl = `${publicUrl}/api/v1/connect/oauth-callback`
  const authorizeParams = {
    integrationName: session.integrationName,
    redirectUrl,
    connectionName: session.connectionName,
    ...(hasSubmittedProps(props) ? { props } : {}),
  }
  const result = await generateAuthorizationUrl(db, encryptionKey, session.orgId, authorizeParams, oauth2, session.oauthAppId || undefined)
  const encryptedState = await encryptOAuthConnectState(result.codeVerifier, props, encryptionKey)

  await updateConnectSession(db, session.id, {
    status: 'CONNECTING',
    oauthState: result.state,
    codeVerifier: encryptedState,
  })

  return result.authorizationUrl
}

function connectionScopeFromSession(scope: string | null | undefined): ConnectionScopeValue {
  return scope === 'WORKSPACE' || scope === 'USER' ? scope : 'ORGANIZATION'
}

function sameConnectionScope(existing: {
  workspaceId?: string | null
  endUserId?: string | null
  scope?: string | null
}, session: ConnectSessionConnectionFields): boolean {
  return (existing.workspaceId || null) === (session.workspaceId || null)
    && (existing.endUserId || null) === (session.endUserId || null)
    && existing.scope === connectionScopeFromSession(session.scope)
}

async function replaceExistingSessionConnection(
  db: Database,
  encryptionKey: string,
  session: ConnectSessionConnectionFields,
  connectionType: ConnectionType,
  connectionValue: unknown,
  oauthAppId?: string,
) {
  const encryptedValue = await encryptObject(connectionValue, encryptionKey)
  return db.transaction(async (tx) => {
    const existing = await findExistingSessionConnection(tx as unknown as Database, session)
    if (!existing || !sameConnectionScope(existing, session)) return null

    const [updated] = await (tx as unknown as Database)
      .update(connections)
      .set({
        workspaceId: session.workspaceId || null,
        endUserId: session.endUserId || null,
        scope: connectionScopeFromSession(session.scope),
        externalId: session.externalId,
        displayName: session.connectionName,
        integrationName: session.integrationName,
        authMethodKey: session.authMethodKey || authMethodKeyForConnectionType(connectionType),
        type: connectionType,
        status: 'ACTIVE',
        value: encryptedValue,
        oauthAppId: oauthAppId ?? session.oauthAppId ?? null,
        suspended: false,
        suspendedAt: null,
        suspendReason: null,
        updatedAt: new Date(),
      })
      .where(eq(connections.id, existing.id))
      .returning()

    const connection = updated || existing
    const boundAlias = await completeConnectSession(tx as unknown as Database, session.id, connection.id)
    if (boundAlias) await syncWorkspaceIntegrationToServers(tx as unknown as Database, boundAlias)
    return {
      ...connection,
      value: connectionValue as typeof connection.value,
    }
  })
}

// GET /api/v1/oauth-apps/available/:integrationName — List available OAuth apps for an integration
route.get('/api/v1/oauth-apps/available/:integrationName', requireOrg, async (c: AppContext) => {
  const integrationName = requiredParam(c, 'integrationName')
  const policy = await getOAuthAppPolicy(c.get('runtime'), c.get('orgId'), integrationName)
  return c.json({
    apps: policy.apps,
    tenantOAuthAppsAllowed: policy.tenantOAuthAppsAllowed,
    platformOAuthAvailable: policy.platformApps.length > 0,
    requiresCustomOAuthApp: policy.platformApps.length === 0,
    upgradeRequired: policy.platformApps.length === 0 && !policy.tenantOAuthAppsAllowed,
    plan: policy.plan,
    limit: Number.isFinite(policy.limit) ? policy.limit : null,
    tenantAppCount: policy.orgApps.length,
    platformAppCount: policy.platformApps.length,
    setupPath: `/settings?tab=oauth-apps&oauthIntegration=${encodeURIComponent(integrationName)}`,
    requiredPlan: 'team',
  })
})

// POST /api/v1/connect/token — Create connect session
route.post('/api/v1/connect/token', requireOrg, async (c: AppContext) => {
  const parsed = connectTokenSchema.safeParse(await c.req.json())
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  return createHostedConnectToken(c, parsed.data)
})

export async function createHostedConnectToken(c: AppContext, data: z.infer<typeof connectTokenSchema>): Promise<Response> {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const {
    integrationName,
    workspaceIntegrationId,
    authMethodKey,
    connectionName,
    externalId,
    endUserId: endUserExternalId,
    workspaceId,
    scope: connScope,
    oauthAppMode,
    oauthAppId,
    successRedirectUri,
    errorRedirectUri,
  } = data

  // Validate redirect URIs to prevent open redirects
  const isAllowedRedirectUri = (uri: string): boolean => {
    try {
      const u = new URL(uri)
      const allowedOrigins = [new URL(config.publicUrl).origin]
      if (config.dashboardUrl) allowedOrigins.push(new URL(config.dashboardUrl).origin)
      return allowedOrigins.includes(u.origin)
    } catch { return false }
  }
  if (successRedirectUri && !isAllowedRedirectUri(successRedirectUri)) {
    return errorResponse(c, 400, 'successRedirectUri must match the public or dashboard URL origin', 'INVALID_REDIRECT_URI')
  }
  if (errorRedirectUri && !isAllowedRedirectUri(errorRedirectUri)) {
    return errorResponse(c, 400, 'errorRedirectUri must match the public or dashboard URL origin', 'INVALID_REDIRECT_URI')
  }

  const workspaceAccess = await requireConnectWorkspaceAccess(c, workspaceId)
  if (workspaceAccess) return workspaceAccess

  const authSelection = await resolveConnectAuthSelection(c, {
    integrationName,
    workspaceId,
    workspaceIntegrationId,
    authMethodKey,
    oauthAppMode,
    oauthAppId,
  })
  if (!authSelection.ok) return authSelection.response

  const sessionAuthority = await requireSessionConnectionWrite(c, {
    scope: connScope, workspaceId, workspaceIntegrationId,
    endUserExternalId, integrationName: authSelection.integrationName, externalId,
    authMethodKey: authSelection.authMethodKey,
  })
  if (!sessionAuthority.allowed) return sessionAuthority.response

  let sessionExternalId = externalId
  if (c.get('authContext')?.authMethod === 'session' && workspaceIntegrationId && connScope === 'WORKSPACE' && !endUserExternalId) {
    const [alias] = await db.select().from(workspaceIntegrations).where(and(
      eq(workspaceIntegrations.id, workspaceIntegrationId), eq(workspaceIntegrations.workspaceId, workspaceId),
    )).limit(1)
    if (alias?.connectionStrategy === 'fixed') {
      sessionExternalId = `wi:${alias.id}`
      if (alias.connectionId) {
        const [existing] = await db.select().from(connections).where(and(
          eq(connections.id, alias.connectionId), eq(connections.orgId, orgId),
        )).limit(1)
        if (!existing || existing.workspaceId !== workspaceId || existing.endUserId || existing.scope !== 'WORKSPACE'
          || existing.integrationName !== authSelection.integrationName || existing.authMethodKey !== authSelection.authMethodKey) {
          return errorResponse(c, 409, 'The shared alias has an incompatible connection. Review its advanced settings.', 'CONNECTION_SCOPE_MISMATCH')
        }
        sessionExternalId = existing.externalId
      }
    }
  }

  // Connection quota check
  const createQuota = await checkResourceQuota(db, runtime.cache, orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'connections',
    metricLabel: 'Connections',
    quota: createQuota,
  })
  if (!createQuota.allowed) {
    return errorResponse(c, 403, `Connection limit reached (${createQuota.current}/${createQuota.limit} on ${createQuota.plan} plan)`, 'QUOTA_EXCEEDED', createQuota)
  }

  // Resolve endUserId string → end_users UUID if provided
  let resolvedEndUserId: string | undefined = sessionAuthority.endUserId
  if (!resolvedEndUserId && endUserExternalId && workspaceId) {
    const result = await ensureExternalEndUser(runtime, { orgId, workspaceId, externalId: endUserExternalId })
    if ('quota' in result) {
      enqueueBillingQuotaResultWarning(runtime, { orgId, metric: 'endUsers', metricLabel: 'End users', quota: result.quota })
      return errorResponse(c, 403, `End user limit reached (${result.quota.current}/${result.quota.limit} on ${result.quota.plan} plan)`, 'QUOTA_EXCEEDED', result.quota)
    }
    resolvedEndUserId = result.endUser.id
  }

  // Capture origin for secure postMessage targeting
  const requestOrigin = c.req.header('origin') || c.req.header('referer')?.replace(/\/[^/]*$/, '') || undefined
  let parsedOrigin: string | undefined
  if (requestOrigin) {
    try {
      parsedOrigin = new URL(requestOrigin).origin
    } catch {
      // Ignore malformed origins; createConnectSession will proceed without one.
    }
  }

  try {
	    const result = await createConnectSession(db, {
	      orgId, workspaceId,
	      workspaceIntegrationId: authSelection.workspaceIntegrationId,
	      integrationName: authSelection.integrationName,
	      authMethodKey: authSelection.authMethodKey,
	      connectionName, externalId: sessionExternalId,
	      endUserId: resolvedEndUserId,
	      scope: connScope,
	      oauthAppMode: authSelection.oauthAppMode,
	      oauthAppId: authSelection.oauthAppId,
	      successRedirectUri, errorRedirectUri,
      origin: parsedOrigin,
      publicUrl: config.publicUrl,
    })

    // Fire-and-forget cleanup
    cleanupExpiredSessions(db).catch(() => {})

    return c.json({
      token: result.token,
      connectUrl: result.connectUrl,
      expiresAt: result.session.expiresAt.toISOString(),
    })
  } catch {
    return errorResponse(c, 500, 'Connection flow could not be started. Please try again.', 'SESSION_CREATE_FAILED')
  }
}

// GET /api/v1/connect/session/:sessionId — Poll session status
route.get('/api/v1/connect/session/:sessionId', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const sessionId = requiredUuidParam(c, 'sessionId')

  const session = await getConnectSessionById(db, sessionId)
  if (!session) return errorResponse(c, 404, 'Session not found', 'NOT_FOUND')
  if (session.orgId !== orgId) return errorResponse(c, 403, 'Access denied', 'FORBIDDEN')
  if (session.workspaceId) {
    const workspaceAccess = await requireConnectWorkspaceAccess(c, session.workspaceId)
    if (workspaceAccess) return workspaceAccess
  } else {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  }

  return c.json({
    session: {
      id: session.id,
      integrationName: session.integrationName,
      workspaceIntegrationId: session.workspaceIntegrationId || null,
      authMethodKey: session.authMethodKey || null,
      oauthAppMode: session.oauthAppMode || null,
      oauthAppId: session.oauthAppId || null,
      connectionName: session.connectionName,
      externalId: session.externalId,
      status: session.status,
      connectionId: session.connectionId,
      error: session.error,
      expiresAt: session.expiresAt.toISOString(),
      createdAt: session.createdAt.toISOString(),
    },
  })
})

// POST /api/v1/connect/session/poll — Token-authenticated session status polling (no requireOrg)
// Used by the dashboard to check session completion without relying on postMessage (CSRF mitigation)
route.post('/api/v1/connect/session/poll', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const { token } = await c.req.json()

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')

  const session = await getConnectSessionByTokenForPoll(db, token)
  if (!session) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')

  return c.json({
    status: session.status,
    connectionId: session.connectionId || null,
    integrationName: session.integrationName,
    workspaceIntegrationId: session.workspaceIntegrationId || null,
    authMethodKey: session.authMethodKey || null,
    oauthAppMode: session.oauthAppMode || null,
    oauthAppId: session.oauthAppId || null,
    externalId: session.externalId,
    error: session.error || null,
  })
})

// POST /api/v1/connect/init — Initialize hosted page (token auth, no requireOrg)
route.post('/api/v1/connect/init', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const { token } = await c.req.json()

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')

  const session = await getConnectSessionByToken(db, token)
  if (!session) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')
  if (session.status !== 'PENDING') return errorResponse(c, 400, 'Session already initialized', 'ALREADY_INITIALIZED')

  const authConfig = await getIntegrationAuthConfig(session.integrationName, session.authMethodKey)
  if (!authConfig) return errorResponse(c, 404, 'Integration not found', 'INTEGRATION_NOT_FOUND')

  const metadata = await getIntegrationMetadata(session.integrationName)
  const oauth2Config = authConfig.oauth2 as IntegrationOAuth2Config | undefined

  let authorizationUrl: string | undefined
  if (authConfig.type.includes('OAUTH2') && oauth2Config) {
    if (!hasAuthProps(authConfig) && !isClientCredentialsOAuth(oauth2Config)) {
      authorizationUrl = await startOAuthConnectSession(
        db,
        config.encryptionKey,
        config.publicUrl,
        session,
        oauth2Config,
      )
    }
  } else {
    await updateConnectSession(db, session.id, { status: 'CONNECTING' })
  }

  // Set CSRF verification cookie — ties this browser to the session.
  // The OAuth callback handler verifies this cookie to prevent session fixation attacks.
  const isSecure = config.publicUrl.startsWith('https')
  c.header('Set-Cookie', `weavz_connect_verify_${session.id}=${session.tokenHash}; HttpOnly; ${isSecure ? 'Secure; ' : ''}SameSite=Lax; Path=/api/v1/connect; Max-Age=3600`)

  return c.json({
    session: {
      id: session.id,
      integrationName: session.integrationName,
      connectionName: session.connectionName,
      externalId: session.externalId,
    },
    integration: {
      displayName: metadata?.displayName || session.integrationName,
      logoUrl: metadata?.logoUrl || null,
      authMethodKey: authConfig.key,
      authType: authConfig.type,
      oauthGrantType: oauth2Config?.grantType || null,
      authDescription: authConfig.description || null,
      props: (authConfig.type === 'CUSTOM_AUTH' || authConfig.type.includes('OAUTH2')) && authConfig.props ? authConfig.props : null,
      usernameLabel: authConfig.username?.displayName || null,
      passwordLabel: authConfig.password?.displayName || null,
    },
    authorizationUrl,
  })
})

// POST /api/v1/connect/property-options — Resolve custom-auth dropdown options for the hosted connect page.
// Token scoped: the caller can only resolve properties for the integration in its own connect session.
route.post('/api/v1/connect/property-options', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.json()
  const token = typeof body.token === 'string' ? body.token : ''
  const propertyName = typeof body.propertyName === 'string' ? body.propertyName : ''
  const input = body.input && typeof body.input === 'object' ? body.input as Record<string, unknown> : {}
  const searchValue = typeof body.searchValue === 'string' ? body.searchValue : ''

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')
  if (!propertyName) return errorResponse(c, 400, 'propertyName required', 'MISSING_PROPERTY')

  const session = await getConnectSessionByToken(db, token)
  if (!session) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')
  if (session.expiresAt < new Date()) return errorResponse(c, 401, 'Connect session expired', 'INVALID_TOKEN')
  if (session.status !== 'PENDING' && session.status !== 'CONNECTING') {
    return errorResponse(c, 400, 'Session is not active', 'INVALID_STATUS')
  }

  const authConfig = await getIntegrationAuthConfig(session.integrationName, session.authMethodKey)
  if (!authConfig || authConfig.type !== 'CUSTOM_AUTH') {
    return errorResponse(c, 400, 'Integration does not use custom auth properties', 'INVALID_AUTH_TYPE')
  }

  const serializedProp = authConfig.props?.[propertyName] as Record<string, unknown> | undefined
  if (!serializedProp) return errorResponse(c, 404, `Property not found: ${propertyName}`, 'NOT_FOUND')

  const propType = serializedProp.type as string
  if (propType !== 'DROPDOWN' && propType !== 'MULTI_SELECT_DROPDOWN' && propType !== 'STATIC_DROPDOWN' && propType !== 'STATIC_MULTI_SELECT_DROPDOWN') {
    return errorResponse(c, 400, `Property ${propertyName} is type ${propType}, not DROPDOWN`, 'NOT_DROPDOWN')
  }

  if (propType === 'STATIC_DROPDOWN' || propType === 'STATIC_MULTI_SELECT_DROPDOWN') {
    return c.json(serializedProp.options || { disabled: false, options: [] })
  }

  const rawProps = await getIntegrationAuthProps(session.integrationName, session.authMethodKey)
  const rawProp = rawProps?.[propertyName] as Record<string, unknown> | undefined
  const optionsFn = rawProp?.options as ((context: unknown, extra: unknown) => Promise<unknown>) | undefined
  if (typeof optionsFn !== 'function') {
    return errorResponse(c, 400, `Property ${propertyName} has no options function`, 'NO_OPTIONS_FN')
  }

  try {
    const result = await optionsFn({ auth: input, ...input }, { searchValue })
    return c.json(result)
  } catch {
    return errorResponse(c, 400, 'Options could not be loaded. Check the previous fields and try again.', 'OPTIONS_FAILED')
  }
})

// POST /api/v1/connect/complete — Submit credentials (token auth)
route.post('/api/v1/connect/complete', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const body = await c.req.json()
  const { token, secretText, username, password, props } = body

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')

  const session = await getConnectSessionByToken(db, token)
  if (!session) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')

  const authConfig = await getIntegrationAuthConfig(session.integrationName, session.authMethodKey)
  if (!authConfig) return errorResponse(c, 404, 'Integration not found', 'INTEGRATION_NOT_FOUND')

  if (isOAuth2AuthConfig(authConfig)) {
    if (session.status !== 'PENDING') return errorResponse(c, 400, 'Session not ready for OAuth authorization', 'INVALID_STATUS')

    const normalized = normalizeAuthPropsForSubmit(authConfig, props)
    if (normalized.error) return errorResponse(c, 400, normalized.error, 'MISSING_CREDENTIALS')
    if (hasAuthProps(authConfig) && !normalized.props) return errorResponse(c, 400, 'props required for OAuth authorization', 'MISSING_CREDENTIALS')

    const oauth2Config = authConfig.oauth2 as IntegrationOAuth2Config
    if (isClientCredentialsOAuth(oauth2Config)) {
      let oauthConnectionValue: unknown
      let oauthConnectionAppId: string | undefined

      try {
        const completeQuota = await checkResourceQuota(db, runtime.cache, session.orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
        enqueueBillingQuotaResultWarning(runtime, {
          orgId: session.orgId,
          metric: 'connections',
          metricLabel: 'Connections',
          quota: completeQuota,
        })
        if (!completeQuota.allowed) {
          const quotaError = `Connection limit reached (${completeQuota.current}/${completeQuota.limit} on ${completeQuota.plan} plan)`
          await failConnectSession(db, session.id, quotaError)
          return errorResponse(c, 403, quotaError, 'QUOTA_EXCEEDED', completeQuota)
        }

        const redirectUrl = `${config.publicUrl}/api/v1/connect/oauth-callback`
        oauthConnectionAppId = session.oauthAppId || undefined
        oauthConnectionValue = await claimOAuth2Token(db, config.encryptionKey, session.orgId, {
          integrationName: session.integrationName,
          code: '',
          redirectUrl,
          grantType: OAuth2GrantType.CLIENT_CREDENTIALS,
          props: normalized.props,
        }, oauth2Config, oauthConnectionAppId)

        const connection = await db.transaction(async (tx) => {
          const created = await createConnection(tx as unknown as Database, config.encryptionKey, {
            orgId: session.orgId,
            workspaceId: session.workspaceId || undefined,
            endUserId: session.endUserId || undefined,
            scope: session.scope as 'ORGANIZATION' | 'WORKSPACE' | 'USER',
            externalId: session.externalId,
            displayName: session.connectionName,
            integrationName: session.integrationName,
            authMethodKey: session.authMethodKey || authConfig.key,
            type: ConnectionType.OAUTH2,
            value: oauthConnectionValue,
            oauthAppId: oauthConnectionAppId,
          })

          const boundAlias = await completeConnectSession(tx as unknown as Database, session.id, created.id)
          if (boundAlias) await syncWorkspaceIntegrationToServers(tx as unknown as Database, boundAlias)
          return created
        })

        const logPromise = logActivity(db, {
          orgId: session.orgId, type: 'connection.created', integrationName: session.integrationName,
          resourceId: connection.id, status: 'success',
          workspaceId: session.workspaceId || undefined,
          metadata: {
            source: 'connect',
            scope: session.scope,
            externalId: session.externalId,
            displayName: session.connectionName,
            endUserId: session.endUserId,
          },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

        return c.json({
          connection: {
            id: connection.id, externalId: connection.externalId, displayName: connection.displayName,
            integrationName: connection.integrationName, type: connection.type, status: connection.status,
          },
        }, 201)
      } catch (error: unknown) {
        let message = connectCreationErrorMessage(error)
        if (isUniqueViolation(error) && oauthConnectionValue !== undefined) {
          const existing = await replaceExistingSessionConnection(
            db,
            config.encryptionKey,
            session,
            ConnectionType.OAUTH2,
            oauthConnectionValue,
            oauthConnectionAppId,
          ).catch(replacementError => {
            error = replacementError
            message = connectCreationErrorMessage(replacementError)
            return null
          })
          if (existing) {
            return c.json({
              connection: {
                id: existing.id, externalId: existing.externalId, displayName: existing.displayName,
                integrationName: existing.integrationName, type: existing.type, status: existing.status,
              },
            }, 201)
          }
        }
        await failConnectSession(db, session.id, message)
        if (isUniqueViolation(error)) {
          return errorResponse(c, 409, message, 'DUPLICATE_CONNECTION')
        }
        return errorResponse(c, 400, message, 'OAUTH_TOKEN_FAILED')
      }
    }

    try {
      const authorizationUrl = await startOAuthConnectSession(
        db,
        config.encryptionKey,
        config.publicUrl,
        session,
        oauth2Config,
        normalized.props,
      )
      return c.json({ authorizationUrl })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OAuth authorization could not be started.'
      return errorResponse(c, 400, message, 'OAUTH_AUTHORIZATION_FAILED')
    }
  }

  if (session.status !== 'CONNECTING') return errorResponse(c, 400, 'Session not in connecting state', 'INVALID_STATUS')

  // Re-check quota at completion time (session may have been minted earlier)
  const completeQuota = await checkResourceQuota(db, runtime.cache, session.orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId: session.orgId,
    metric: 'connections',
    metricLabel: 'Connections',
    quota: completeQuota,
  })
  if (!completeQuota.allowed) {
    const quotaError = `Connection limit reached (${completeQuota.current}/${completeQuota.limit} on ${completeQuota.plan} plan)`
    await failConnectSession(db, session.id, quotaError)
    return errorResponse(c, 403, quotaError, 'QUOTA_EXCEEDED', completeQuota)
  }

  let connectionType: ConnectionType
  let connectionValue: unknown

  if (authConfig.type === 'SECRET_TEXT') {
    if (!secretText) return errorResponse(c, 400, 'secretText required', 'MISSING_CREDENTIALS')
    connectionType = ConnectionType.SECRET_TEXT
    connectionValue = { type: ConnectionType.SECRET_TEXT, secret_text: secretText }
  } else if (authConfig.type === 'BASIC_AUTH') {
    if (!username || !password) return errorResponse(c, 400, 'username and password required', 'MISSING_CREDENTIALS')
    connectionType = ConnectionType.BASIC_AUTH
    connectionValue = { type: ConnectionType.BASIC_AUTH, username, password }
  } else if (authConfig.type === 'CUSTOM_AUTH') {
    if (!props || typeof props !== 'object') return errorResponse(c, 400, 'props required for CUSTOM_AUTH', 'MISSING_CREDENTIALS')
    connectionType = ConnectionType.CUSTOM_AUTH
    connectionValue = { type: ConnectionType.CUSTOM_AUTH, props }
  } else {
    return errorResponse(c, 400, 'Auth type not supported for direct submission', 'UNSUPPORTED_AUTH_TYPE')
  }

  try {
    const connection = await db.transaction(async (tx) => {
      const created = await createConnection(tx as unknown as Database, config.encryptionKey, {
        orgId: session.orgId,
        workspaceId: session.workspaceId || undefined,
        endUserId: session.endUserId || undefined,
        scope: session.scope as 'ORGANIZATION' | 'WORKSPACE' | 'USER',
        externalId: session.externalId,
        displayName: session.connectionName,
	        integrationName: session.integrationName,
	        authMethodKey: session.authMethodKey || authConfig.key,
	        type: connectionType,
        value: connectionValue,
        oauthAppId: session.oauthAppId || undefined,
      })

      const boundAlias = await completeConnectSession(tx as unknown as Database, session.id, created.id)
      if (boundAlias) await syncWorkspaceIntegrationToServers(tx as unknown as Database, boundAlias)
      return created
    })

    const logPromise = logActivity(db, {
      orgId: session.orgId, type: 'connection.created', integrationName: session.integrationName,
      resourceId: connection.id, status: 'success',
      workspaceId: session.workspaceId || undefined,
      metadata: {
        source: 'connect',
        scope: session.scope,
        externalId: session.externalId,
        displayName: session.connectionName,
        endUserId: session.endUserId,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({
      connection: {
        id: connection.id, externalId: connection.externalId, displayName: connection.displayName,
        integrationName: connection.integrationName, type: connection.type, status: connection.status,
      },
    }, 201)
  } catch (error: unknown) {
    let message = connectCreationErrorMessage(error)
    if (isUniqueViolation(error)) {
      const existing = await replaceExistingSessionConnection(db, config.encryptionKey, session, connectionType, connectionValue).catch(replacementError => {
        error = replacementError
        message = connectCreationErrorMessage(replacementError)
        return null
      })
      if (existing) {
        return c.json({
          connection: {
            id: existing.id, externalId: existing.externalId, displayName: existing.displayName,
            integrationName: existing.integrationName, type: existing.type, status: existing.status,
          },
        }, 201)
      }
    }
    await failConnectSession(db, session.id, message)
    if (isUniqueViolation(error)) {
      return errorResponse(c, 409, message, 'DUPLICATE_CONNECTION')
    }
    return errorResponse(c, 500, message, 'CONNECTION_CREATE_FAILED')
  }
})

// GET /api/v1/connect/oauth-callback — OAuth provider redirect (no auth)
route.get('/api/v1/connect/oauth-callback', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const code = c.req.query('code')
  const state = c.req.query('state')
  const error = c.req.query('error')
  const errorDescription = c.req.query('error_description')

  const fallbackOrigin = config.dashboardUrl || config.publicUrl

  if (!state) {
    return c.html(renderOAuthCallbackPage({ status: 'error', error: 'Missing state parameter', origin: fallbackOrigin }))
  }

  const session = await getConnectSessionByOAuthState(db, state)
  if (!session) {
    return c.html(renderOAuthCallbackPage({ status: 'error', error: 'Invalid or expired session', origin: fallbackOrigin }))
  }

  // Use the origin stored when the connect session was created
  const sessionOrigin = session.origin || fallbackOrigin

  if (session.status === 'COMPLETED' && session.connectionId) {
    return c.html(renderOAuthCallbackPage({
      status: 'success',
      connectionId: session.connectionId,
      integrationName: session.integrationName,
      externalId: session.externalId,
      successRedirectUri: session.successRedirectUri,
      origin: sessionOrigin,
    }))
  }

  if (session.status === 'FAILED') {
    return c.html(renderOAuthCallbackPage({
      status: 'error',
      error: session.error || 'Connection failed. Please try again.',
      errorRedirectUri: session.errorRedirectUri,
      origin: sessionOrigin,
    }))
  }

  if (session.expiresAt < new Date()) {
    await failConnectSession(db, session.id, 'Session expired')
    return c.html(renderOAuthCallbackPage({ status: 'error', error: 'Session expired. Please try connecting again.', origin: sessionOrigin }))
  }

  // CSRF verification: the connect/init handler sets a cookie with the session's tokenHash.
  // If the cookie is missing or doesn't match, the user didn't initiate this OAuth flow
  // from our connect page — possible session fixation attack.
  const cookies = (c.req.header('Cookie') || '').split(';').map(cookie => cookie.trim())
  const sessionCookiePrefix = `weavz_connect_verify_${session.id}=`
  const sessionCookie = cookies.find(cookie => cookie.startsWith(sessionCookiePrefix))
  // Older in-flight sessions used one shared cookie. Only fall back when this
  // session's cookie is absent; an invalid session cookie must still fail.
  const legacyCookiePrefix = 'weavz_connect_verify='
  const legacyCookie = cookies.find(cookie => cookie.startsWith(legacyCookiePrefix))
  const verifyCookie = sessionCookie !== undefined
    ? sessionCookie.slice(sessionCookiePrefix.length)
    : legacyCookie?.slice(legacyCookiePrefix.length)
  if (!verifyCookie || verifyCookie !== session.tokenHash) {
    return c.html(renderOAuthCallbackPage({ status: 'error', error: 'Session verification failed. Please try connecting again.', origin: sessionOrigin }))
  }

  if (error) {
    const message = providerOAuthErrorMessage(error, errorDescription)
    await failConnectSession(db, session.id, message)
    return c.html(renderOAuthCallbackPage({
      status: 'error',
      error: message,
      errorRedirectUri: session.errorRedirectUri,
      origin: sessionOrigin,
    }))
  }

  if (!code) {
    await failConnectSession(db, session.id, 'Missing authorization code')
    return c.html(renderOAuthCallbackPage({ status: 'error', error: 'Missing authorization code', origin: sessionOrigin }))
  }

  let oauthConnectionValue: unknown
  let oauthConnectionAppId: string | undefined

  try {
    // Re-check quota right before creating connection (OAuth callback may arrive long after session start)
    const oauthQuota = await checkResourceQuota(db, runtime.cache, session.orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
    enqueueBillingQuotaResultWarning(runtime, {
      orgId: session.orgId,
      metric: 'connections',
      metricLabel: 'Connections',
      quota: oauthQuota,
    })
    if (!oauthQuota.allowed) {
      const quotaError = `Connection limit reached (${oauthQuota.current}/${oauthQuota.limit} on ${oauthQuota.plan} plan)`
      await failConnectSession(db, session.id, quotaError)
      return c.html(renderOAuthCallbackPage({
        status: 'error',
        error: quotaError,
        errorRedirectUri: session.errorRedirectUri,
        origin: sessionOrigin,
      }))
    }

    const authConfig = await getIntegrationAuthConfig(session.integrationName, session.authMethodKey)
    if (!authConfig?.oauth2) {
      throw new Error('Invalid OAuth2 configuration')
    }

    const oauthConnectState = await decryptOAuthConnectState(session.codeVerifier, config.encryptionKey)

    const redirectUrl = `${config.publicUrl}/api/v1/connect/oauth-callback`
    oauthConnectionAppId = session.oauthAppId || undefined
    oauthConnectionValue = await claimOAuth2Token(db, config.encryptionKey, session.orgId, {
      integrationName: session.integrationName,
      code,
      redirectUrl,
      codeVerifier: oauthConnectState.codeVerifier,
      props: oauthConnectState.props,
    }, authConfig.oauth2 as IntegrationOAuth2Config, oauthConnectionAppId)

    const connection = await db.transaction(async (tx) => {
      const created = await createConnection(tx as unknown as Database, config.encryptionKey, {
        orgId: session.orgId,
        workspaceId: session.workspaceId || undefined,
        endUserId: session.endUserId || undefined,
        scope: session.scope as 'ORGANIZATION' | 'WORKSPACE' | 'USER',
        externalId: session.externalId,
        displayName: session.connectionName,
	        integrationName: session.integrationName,
	        authMethodKey: session.authMethodKey || authConfig.key,
	        type: ConnectionType.OAUTH2,
        value: oauthConnectionValue,
        oauthAppId: oauthConnectionAppId,
      })

      const boundAlias = await completeConnectSession(tx as unknown as Database, session.id, created.id)
      if (boundAlias) await syncWorkspaceIntegrationToServers(tx as unknown as Database, boundAlias)
      return created
    })

    const logPromise = logActivity(db, {
      orgId: session.orgId, type: 'connection.created', integrationName: session.integrationName,
      resourceId: connection.id, status: 'success',
      workspaceId: session.workspaceId || undefined,
      metadata: {
        source: 'connect',
        scope: session.scope,
        externalId: session.externalId,
        displayName: session.connectionName,
        endUserId: session.endUserId,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.html(renderOAuthCallbackPage({
      status: 'success',
      connectionId: connection.id,
      integrationName: session.integrationName,
      externalId: session.externalId,
      successRedirectUri: session.successRedirectUri,
      origin: sessionOrigin,
    }))
  } catch (error: unknown) {
    if (isUniqueViolation(error) && oauthConnectionValue !== undefined) {
      const existing = await replaceExistingSessionConnection(
        db,
        config.encryptionKey,
        session,
        ConnectionType.OAUTH2,
        oauthConnectionValue,
        oauthConnectionAppId,
      ).catch(replacementError => { error = replacementError; return null })
      if (existing) {
        return c.html(renderOAuthCallbackPage({
          status: 'success',
          connectionId: existing.id,
          integrationName: session.integrationName,
          externalId: session.externalId,
          successRedirectUri: session.successRedirectUri,
          origin: sessionOrigin,
        }))
      }
    }

    const latestSession = await getConnectSessionByOAuthState(db, state)
    if (latestSession?.status === 'COMPLETED' && latestSession.connectionId) {
      return c.html(renderOAuthCallbackPage({
        status: 'success',
        connectionId: latestSession.connectionId,
        integrationName: latestSession.integrationName,
        externalId: latestSession.externalId,
        successRedirectUri: latestSession.successRedirectUri,
        origin: sessionOrigin,
      }))
    }

    const message = connectCreationErrorMessage(error)
    await failConnectSession(db, session.id, message)
    return c.html(renderOAuthCallbackPage({
      status: 'error',
      error: message,
      errorRedirectUri: session.errorRedirectUri,
      origin: sessionOrigin,
    }))
  }
})

// GET /connect — Hosted connect page (no auth, public)
route.get('/connect', (c: AppContext) => {
  const runtime = c.get('runtime')
  const origin = c.req.query('origin') || undefined
  return c.html(renderConnectPage(runtime.config.publicUrl, origin))
})

export default route
