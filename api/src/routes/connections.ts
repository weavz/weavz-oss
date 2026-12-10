import { Hono } from 'hono'
import { paginationQuerySchema } from '../schemas/pagination'
import { connections, endUsers } from '@weavz/core/db'
import { eq, and, isNull, inArray, sql, desc } from 'drizzle-orm'
import { encryptObject } from '@weavz/core/crypto'
import { logActivity } from '@weavz/core/observability'
import { getAllowedWorkspaceIds, requireOrgScope } from '@weavz/core/auth'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { getConnectionWithRefresh, revokeDeletedWakaTimeConnections, type DecryptedConnection } from '@weavz/core/connections'
import { getIntegrationAuthConfig } from '@weavz/core/integrations'
import { authMethodKeyForConnectionType, connectionTypeMatchesAuthMethod } from '@weavz/core/types'
import { createConnectionSchema, resolveConnectionSchema, connectionIdQuerySchema } from '../schemas/connections'
import { resolveOAuthAppIdForConnect } from '../lib/connect/oauth-app-policy'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { resolveConnectionObserved } from '../lib/observability/connections'
import { requestActivitySource } from '../lib/activity/source'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import { ensureExternalEndUser } from '../lib/end-users/ensure-external'
import { requireSessionConnectionWrite } from '../lib/connections/session-authority'
import type { AppBindings, AppContext } from './_helpers'
import { requireDashboardSession, requireOrg, errorResponse, isUniqueViolation, requiredUuidParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

export function sanitizeConnection(conn: Pick<DecryptedConnection, 'id' | 'externalId' | 'displayName' | 'integrationName' | 'authMethodKey' | 'type' | 'status' | 'scope' | 'workspaceId' | 'createdAt' | 'updatedAt'>, endUserExternalId?: string | null) {
  return {
    id: conn.id,
    externalId: conn.externalId,
    displayName: conn.displayName,
    integrationName: conn.integrationName,
    authMethodKey: conn.authMethodKey,
    type: conn.type,
    status: conn.status,
    scope: conn.scope,
    workspaceId: conn.workspaceId,
    endUserId: endUserExternalId ?? null,
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
  }
}

route.get('/api/v1/connections', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = c.req.query('id')

  if (id) {
    if (!connectionIdQuerySchema.safeParse(id).success) return errorResponse(c, 400, 'id must be a valid UUID', 'VALIDATION_ERROR')
    const [row] = await db.select({
      conn: connections,
      euExternalId: endUsers.externalId,
    }).from(connections)
      .leftJoin(endUsers, eq(connections.endUserId, endUsers.id))
      .where(and(eq(connections.id, id), eq(connections.orgId, orgId)))
      .limit(1)
    if (!row) return errorResponse(c, 404, 'Connection not found', 'NOT_FOUND')
    if (row.conn.workspaceId) {
      const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, row.conn.workspaceId)
      if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
    } else {
      const scopeCheck = requireOrgScope(c.get('authContext'))
      if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
    }
    return c.json({ connection: sanitizeConnection(row.conn, row.euExternalId) })
  }

  const includeSuspended = c.req.query('includeSuspended') === 'true'
  const pagination = paginationQuerySchema.safeParse(c.req.query())
  if (!pagination.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(pagination.error))
  const { limit, offset } = pagination.data

  const allowedIds = getAllowedWorkspaceIds(c.get('authContext'))
  const scopeFilter = allowedIds ? inArray(connections.workspaceId, allowedIds) : undefined

  const whereClause = and(
    eq(connections.orgId, orgId),
    includeSuspended ? undefined : isNull(connections.suspendedAt),
    scopeFilter,
  )

  const [results, countRows] = await Promise.all([
    db.select({
      conn: connections,
      euExternalId: endUsers.externalId,
    }).from(connections)
      .leftJoin(endUsers, eq(connections.endUserId, endUsers.id))
      .where(whereClause)
      .orderBy(desc(connections.createdAt), desc(connections.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)::int` })
      .from(connections)
      .where(whereClause),
  ])
  const total = countRows?.[0]?.total ?? results.length

  return c.json({ connections: results.map(r => sanitizeConnection(r.conn, r.euExternalId)), total })
})

route.post('/api/v1/connections', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createConnectionSchema.safeParse(body)

  if (!parsed.success) {
    return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  }
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  if (parsed.data.workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, parsed.data.workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  } else {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  }

  const sessionAuthority = await requireSessionConnectionWrite(c, {
    ...parsed.data,
    endUserId: undefined,
    endUserExternalId: parsed.data.endUserId,
    authMethodKey: parsed.data.authMethodKey || authMethodKeyForConnectionType(parsed.data.type),
  })
  if (!sessionAuthority.allowed) return sessionAuthority.response

  const quota = await checkResourceQuota(db, cache, orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'connections',
    metricLabel: 'Connections',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `Connection limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  const {
    type, externalId, displayName, integrationName, authMethodKey: requestedAuthMethodKey, workspaceId, endUserId: endUserExternalId, scope,
    oauthAppId, secretText, username, password, props,
    accessToken, refreshToken, tokenType, expiresIn, scope_oauth, data
  } = parsed.data
  const authMethodKey = requestedAuthMethodKey || authMethodKeyForConnectionType(type)
  let resolvedOAuthAppId = oauthAppId

  const integrationAuthOption = await getIntegrationAuthConfig(integrationName, authMethodKey)
  if (!integrationAuthOption || integrationAuthOption.type === 'NONE') {
    return errorResponse(c, 400, `Integration '${integrationName}' does not support auth method '${authMethodKey}'`, 'INVALID_AUTH_METHOD')
  }
  if (!connectionTypeMatchesAuthMethod(type, integrationAuthOption)) {
    return errorResponse(c, 400, `authMethodKey '${authMethodKey}' is not compatible with connection type '${type}'`, 'INVALID_AUTH_METHOD')
  }

  if (type === 'OAUTH2' || type === 'PLATFORM_OAUTH2') {
    const appResolution = await resolveOAuthAppIdForConnect(
      runtime,
      orgId,
      integrationName,
      oauthAppId ? 'custom' : 'weavz_managed',
      oauthAppId,
    )
    if ('error' in appResolution) {
      return errorResponse(c, appResolution.error.status, appResolution.error.error, appResolution.error.code, appResolution.error.details)
    }
    resolvedOAuthAppId = appResolution.oauthAppId
  } else if (oauthAppId) {
    return errorResponse(c, 400, 'oauthAppId can only be set for OAuth2 connections', 'INVALID_OAUTH_APP')
  }

  let value: object
  switch (type) {
    case 'SECRET_TEXT':
      value = { type, secret_text: secretText }
      break
    case 'BASIC_AUTH':
      value = { type, username, password }
      break
    case 'CUSTOM_AUTH':
      value = { type, props }
      break
    case 'OAUTH2':
    case 'PLATFORM_OAUTH2':
      value = {
        type,
        access_token: accessToken,
        refresh_token: refreshToken,
        token_type: tokenType || 'Bearer',
        expires_in: expiresIn,
        scope: scope_oauth,
        claimed_at: Date.now(),
        data: data || {},
        props,
      }
      break
    default:
      value = { type, props }
  }

  const encrypted = await encryptObject(value, config.encryptionKey)

  // Auto-create end user if endUserId + workspaceId provided
  let resolvedEndUserId: string | null = sessionAuthority.endUserId || null
  if (!resolvedEndUserId && endUserExternalId && workspaceId) {
    const result = await ensureExternalEndUser(runtime, { orgId, workspaceId, externalId: endUserExternalId })
    if ('quota' in result) {
      enqueueBillingQuotaResultWarning(runtime, { orgId, metric: 'endUsers', metricLabel: 'End users', quota: result.quota })
      return errorResponse(c, 403, `End user limit reached (${result.quota.current}/${result.quota.limit} on ${result.quota.plan} plan)`, 'QUOTA_EXCEEDED', result.quota)
    }
    resolvedEndUserId = result.endUser.id
  }

  try {
    const [conn] = await db.insert(connections).values({
      orgId, workspaceId, endUserId: resolvedEndUserId,
      scope: scope || 'ORGANIZATION',
      externalId, displayName, integrationName, authMethodKey, type,
      status: 'ACTIVE', value: encrypted,
      oauthAppId: resolvedOAuthAppId || undefined,
    }).returning()

    const logPromise = logActivity(db, {
      orgId, type: 'connection.created', integrationName,
      resourceId: conn.id, status: 'success', userId: c.get('userId'),
      workspaceId: conn.workspaceId || undefined,
      metadata: {
        source: requestSource,
        scope: conn.scope,
        externalId: conn.externalId,
        displayName: conn.displayName,
        endUserId: conn.endUserId,
        endUserExternalId: endUserExternalId || null,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ connection: sanitizeConnection(conn, endUserExternalId || null) }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) {
      return errorResponse(c, 409, 'Connection with this externalId already exists for this integration', 'DUPLICATE')
    }
    throw error
  }
})

route.delete('/api/v1/connections/:id', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const [existing] = await db.select({
    integrationName: connections.integrationName,
    workspaceId: connections.workspaceId,
    endUserId: connections.endUserId,
    scope: connections.scope,
  })
    .from(connections).where(and(eq(connections.id, id), eq(connections.orgId, orgId))).limit(1)

  if (!existing) return errorResponse(c, 404, 'Connection not found', 'NOT_FOUND')
  if (existing.workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, existing.workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  } else {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  }

  const sessionAuthority = await requireSessionConnectionWrite(c, { ...existing, connectionId: id })
  if (!sessionAuthority.allowed) return sessionAuthority.response

  const result = await db.delete(connections).where(
    and(eq(connections.id, id), eq(connections.orgId, orgId))
  ).returning()

  if (result.length === 0) return errorResponse(c, 404, 'Connection not found', 'NOT_FOUND')
  await revokeDeletedWakaTimeConnections(db, runtime.config.encryptionKey, result)

  const logPromise = logActivity(db, {
    orgId, type: 'connection.deleted', integrationName: existing?.integrationName,
    resourceId: id, status: 'success', userId: c.get('userId'),
    workspaceId: existing?.workspaceId || undefined,
    metadata: {
      source: requestSource,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ deleted: true, id })
})

route.post('/api/v1/connections/resolve', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = resolveConnectionSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, parsed.data.workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  try {
    // Resolve endUserId string → end_users UUID if provided
    let resolvedEndUserId: string | null = null
    if (parsed.data.endUserId && parsed.data.workspaceId) {
      const [eu] = await db.select().from(endUsers).where(
        and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, parsed.data.workspaceId), eq(endUsers.externalId, parsed.data.endUserId))
      ).limit(1)
      if (!eu) return errorResponse(c, 404, 'End user not found in this workspace', 'END_USER_NOT_FOUND')
      resolvedEndUserId = eu.id
    }

    const connection = await resolveConnectionObserved(runtime, {
      integrationName: parsed.data.integrationName,
      externalId: parsed.data.externalId,
      orgId,
      workspaceId: parsed.data.workspaceId,
      endUserId: resolvedEndUserId,
      authMethodKey: parsed.data.authMethodKey,
    }, c.get('observability'), c.get('logger'))

    return c.json({ connection: sanitizeConnection(connection, parsed.data.endUserId || null) })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(c, 404, message, 'CONNECTION_NOT_FOUND')
  }
})

route.post('/api/v1/oauth/refresh', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const { externalId } = await c.req.json()

  if (typeof externalId !== 'string' || !externalId) return errorResponse(c, 400, 'externalId required', 'MISSING_ID')

  const matches = await db.select().from(connections).where(and(eq(connections.orgId, orgId), eq(connections.externalId, externalId))).limit(2)
  if (matches.length > 1) return errorResponse(c, 400, 'This externalId matches multiple connections. Use a unique connection externalId to refresh it.', 'AMBIGUOUS_CONNECTION')
  const [existing] = matches
  if (!existing) return errorResponse(c, 404, 'Connection not found', 'NOT_FOUND')
  if (existing.workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, existing.workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }
  const sessionAuthority = await requireSessionConnectionWrite(c, { ...existing, connectionId: existing.id })
  if (!sessionAuthority.allowed) return sessionAuthority.response

  try {
    const connection = await getConnectionWithRefresh(db, cache, config.encryptionKey, orgId, externalId)
    if (!connection) return errorResponse(c, 404, 'Connection not found', 'NOT_FOUND')

    return c.json({
      connection: {
        id: connection.id, externalId: connection.externalId, displayName: connection.displayName,
        integrationName: connection.integrationName, type: connection.type, status: connection.status,
      },
      refreshed: true,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(c, 400, message, 'REFRESH_FAILED')
  }
})

export default route
