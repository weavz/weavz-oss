import { Hono } from 'hono'
import { endUsers, mcpServers, connections, workspaces, workspaceIntegrations } from '@weavz/core/db'
import { eq, and, or, inArray, isNull, sql } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { getAllowedWorkspaceIds, sendEmail, endUserInviteEmail } from '@weavz/core/auth'
import { checkResourceQuota, checkAndIncrementEmailQuota, getOrgPlan, getPlanLimits, isBillingEnforced } from '@weavz/core/billing'
import { getIntegrationMetadata, getIntegrationAuthConfig } from '@weavz/core/integrations'
import type { OAuthAppMode } from '@weavz/core/types'
import { renderPortalPage } from '../lib/connect/portal-page'
import {
  END_USER_TOKEN_PREFIX,
  generateEndUserPortalToken,
  hashEndUserPortalToken,
  verifyStableEndUserPortalToken,
} from '../lib/connect/end-user-portal-token'
import { resolveOAuthAppIdForConnect, type OAuthAppResolutionError } from '../lib/connect/oauth-app-policy'
import { createConnectSession, revokeDeletedWakaTimeConnections, workspaceIntegrationUserConnectionExternalId } from '@weavz/core/connections'
import { createEndUserSchema, updateEndUserSchema, connectTokenSchema, inviteEndUserSchema, listEndUsersQuerySchema } from '../schemas/end-users'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { withEndUserAdmission } from '../lib/end-users/ensure-external'
import { requireSessionEndUserCapability, requireSessionEndUserManagement } from '../lib/end-users/authority'
import { requestActivitySource } from '../lib/activity/source'
import { enqueueBillingLimitWarning, enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, isUniqueViolation, requiredUuidParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

async function requireEndUserWorkspaceAccess(c: AppContext, workspaceId: string): Promise<Response | null> {
  const orgId = c.get('orgId')
  const { db } = c.get('runtime')
  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  return null
}

function oauthResolutionErrorResponse(c: AppContext, error: OAuthAppResolutionError): Response {
  return errorResponse(c, error.status, error.error, error.code, error.details)
}

const DEFAULT_EXPIRY_SECONDS = 7 * 24 * 60 * 60 // 7 days

function sanitizeEndUser(eu: typeof endUsers.$inferSelect, connectionCount = 0) {
  return {
    id: eu.id,
    workspaceId: eu.workspaceId,
    externalId: eu.externalId,
    displayName: eu.displayName,
    email: eu.email,
    metadata: eu.metadata,
    connectionCount,
    type: eu.authUserId ? 'member' as const : 'external' as const,
    createdAt: eu.createdAt.toISOString(),
    updatedAt: eu.updatedAt.toISOString(),
  }
}

type WorkspaceIntegrationRow = typeof workspaceIntegrations.$inferSelect

type EndUserConnectTokenConfig = {
  integrationName?: string
  workspaceIntegrationId?: string
  integrationAlias?: string
}

function parseConnectTokenConfig(value: unknown): EndUserConnectTokenConfig | null {
  if (!value || typeof value !== 'object') return null
  const config = value as Record<string, unknown>
  return {
    integrationName: typeof config.integrationName === 'string' ? config.integrationName : undefined,
    workspaceIntegrationId: typeof config.workspaceIntegrationId === 'string' ? config.workspaceIntegrationId : undefined,
    integrationAlias: typeof config.integrationAlias === 'string' ? config.integrationAlias : undefined,
  }
}

async function isConnectableWorkspaceIntegration(wi: WorkspaceIntegrationRow): Promise<boolean> {
  if (wi.connectionStrategy === 'fixed') return false
  const authConfig = await getIntegrationAuthConfig(wi.integrationName, wi.authMethodKey)
  return Boolean(authConfig && authConfig.type !== 'NONE')
}

function endUserPortalConnectionExternalIds(eu: typeof endUsers.$inferSelect, wi: WorkspaceIntegrationRow): string[] {
  const externalPrefix = eu.externalId || eu.id
  return [
    workspaceIntegrationUserConnectionExternalId({ endUserId: eu.id, workspaceIntegrationId: wi.id }),
    `${externalPrefix}_${wi.id}`,
    `${externalPrefix}_${wi.integrationName}`,
  ]
}

async function resolveConnectTokenConfig(
  c: AppContext,
  workspaceId: string,
  selector: { integrationName?: string; workspaceIntegrationId?: string },
): Promise<
  | { connectTokenConfig: EndUserConnectTokenConfig | null; integrationName?: string }
  | { response: Response }
> {
  const { db } = c.get('runtime')

  if (selector.workspaceIntegrationId) {
    const [wi] = await db.select().from(workspaceIntegrations)
      .where(and(eq(workspaceIntegrations.id, selector.workspaceIntegrationId), eq(workspaceIntegrations.workspaceId, workspaceId)))
      .limit(1)

    if (!wi) return { response: errorResponse(c, 404, 'Workspace integration not found', 'WORKSPACE_INTEGRATION_NOT_FOUND') }
    if (!await isConnectableWorkspaceIntegration(wi)) {
      return { response: errorResponse(c, 400, 'Workspace integration does not support end-user connection invites', 'INTEGRATION_NOT_CONNECTABLE') }
    }

    return {
      connectTokenConfig: {
        workspaceIntegrationId: wi.id,
        integrationName: wi.integrationName,
        integrationAlias: wi.alias,
      },
      integrationName: wi.integrationName,
    }
  }

  if (selector.integrationName) {
    const matches = await db.select().from(workspaceIntegrations)
      .where(and(eq(workspaceIntegrations.workspaceId, workspaceId), eq(workspaceIntegrations.integrationName, selector.integrationName)))

    if (matches.length === 0) {
      return { response: errorResponse(c, 404, 'Integration is not configured in this workspace', 'WORKSPACE_INTEGRATION_NOT_FOUND') }
    }

    const connectable = []
    for (const wi of matches) {
      if (await isConnectableWorkspaceIntegration(wi)) connectable.push(wi)
    }

    if (connectable.length === 0) {
      return { response: errorResponse(c, 400, 'Integration does not support end-user connection invites', 'INTEGRATION_NOT_CONNECTABLE') }
    }

    return {
      connectTokenConfig: { integrationName: selector.integrationName },
      integrationName: selector.integrationName,
    }
  }

  return { connectTokenConfig: null }
}

async function filterConnectableWorkspaceIntegrations(
  integrations: WorkspaceIntegrationRow[],
  tokenConfig: EndUserConnectTokenConfig | null,
): Promise<WorkspaceIntegrationRow[]> {
  const filtered = tokenConfig?.workspaceIntegrationId
    ? integrations.filter(pi => pi.id === tokenConfig.workspaceIntegrationId)
    : tokenConfig?.integrationName
      ? integrations.filter(pi => pi.integrationName === tokenConfig.integrationName)
      : integrations

  const connectable = []
  for (const integration of filtered) {
    if (await isConnectableWorkspaceIntegration(integration)) connectable.push(integration)
  }
  return connectable
}

async function loadEndUserForPortalToken(
  c: AppContext,
  token: string,
): Promise<{ eu: typeof endUsers.$inferSelect; tokenConfig: EndUserConnectTokenConfig | null } | Response> {
  if (!token.startsWith(END_USER_TOKEN_PREFIX)) {
    return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')
  }

  const runtime = c.get('runtime')
  const { db, config } = runtime
  const stable = await verifyStableEndUserPortalToken(config.encryptionKey, token)
  if (stable) {
    const [eu] = await db.select().from(endUsers)
      .where(eq(endUsers.id, stable.endUserId))
      .limit(1)
    if (!eu) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')
    return { eu, tokenConfig: null }
  }

  const tokenHash = await hashEndUserPortalToken(token)
  const [eu] = await db.select().from(endUsers)
    .where(eq(endUsers.connectTokenHash, tokenHash))
    .limit(1)

  if (!eu) return errorResponse(c, 401, 'Invalid or expired token', 'INVALID_TOKEN')
  if (!eu.connectTokenExpiresAt || new Date() > eu.connectTokenExpiresAt) {
    return errorResponse(c, 401, 'Token has expired', 'TOKEN_EXPIRED')
  }

  return { eu, tokenConfig: parseConnectTokenConfig(eu.connectTokenConfig) }
}

// POST /api/v1/end-users — Create
route.post('/api/v1/end-users', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionEndUserManagement(c); if (managerDenied) return managerDenied
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createEndUserSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const { workspaceId, externalId, displayName, email, metadata } = parsed.data

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, workspaceId)
  if (workspaceAccess) return workspaceAccess

  try {
    const admission = await withEndUserAdmission(db, orgId, async (tx) => {
      const [existing] = await tx.select({ id: endUsers.id }).from(endUsers)
        .where(and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, workspaceId), eq(endUsers.externalId, externalId)))
        .limit(1)
      if (existing) return { kind: 'duplicate' as const }

      const quota = await checkResourceQuota(tx, cache, orgId, 'endUsers', undefined, { billingEnabled: isBillingEnforced(config) })
      if (!quota.allowed) return { kind: 'denied' as const, quota }

      const [endUser] = await tx.insert(endUsers).values({
        orgId,
        workspaceId,
        externalId,
        displayName: displayName || null,
        email: email || null,
        metadata: metadata || null,
      }).returning()
      return { kind: 'created' as const, quota, endUser }
    })

    if (admission.kind === 'duplicate') {
      return errorResponse(c, 409, 'End user with this externalId already exists in this workspace', 'DUPLICATE')
    }
    const { quota } = admission
    enqueueBillingQuotaResultWarning(runtime, {
      orgId,
      metric: 'endUsers',
      metricLabel: 'End users',
      quota,
    })
    if (admission.kind === 'denied') {
      return errorResponse(c, 403, `End user limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
    }
    const eu = admission.endUser

    const logPromise = logActivity(db, {
      orgId, type: 'end_user.created', resourceId: eu.id, status: 'success',
      userId: c.get('userId'),
      workspaceId,
      metadata: {
        source: requestSource,
        externalId,
        displayName: displayName || null,
        email: email || null,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ endUser: sanitizeEndUser(eu) }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) {
      return errorResponse(c, 409, 'End user with this externalId already exists in this workspace', 'DUPLICATE')
    }
    throw error
  }
})

// GET /api/v1/end-users?workspaceId=xxx — List
route.get('/api/v1/end-users', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const workspaceId = c.req.query('workspaceId')

  if (!workspaceId) return errorResponse(c, 400, 'workspaceId query parameter required', 'MISSING_WORKSPACE')

  const pagination = listEndUsersQuerySchema.safeParse(c.req.query())
  if (!pagination.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(pagination.error))
  const { limit, offset, search } = pagination.data

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, workspaceId)
  if (workspaceAccess) return workspaceAccess

  // A fixed escape character keeps %, _ and the escape character itself
  // literal without depending on database backslash-string settings.
  const pattern = search ? `%${search.replace(/[!%_]/g, '!$&')}%` : undefined
  const whereClause = and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, workspaceId), pattern ? or(
    sql`${endUsers.externalId} ILIKE ${pattern} ESCAPE '!'`,
    sql`${endUsers.displayName} ILIKE ${pattern} ESCAPE '!'`,
    sql`${endUsers.email} ILIKE ${pattern} ESCAPE '!'`,
  ) : undefined)

  const [endUserRows, countRows] = await Promise.all([
    db
      .select()
      .from(endUsers)
      .where(whereClause)
      .orderBy(endUsers.createdAt, endUsers.id)
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)::int` })
      .from(endUsers)
      .where(whereClause),
  ])

  const endUserIds = endUserRows.map(eu => eu.id)
  const connectionCountRows = endUserIds.length > 0
    ? await db
      .select({
        endUserId: connections.endUserId,
        total: sql<number>`count(*)::int`,
      })
      .from(connections)
      .where(and(
        eq(connections.orgId, orgId),
        eq(connections.workspaceId, workspaceId),
        isNull(connections.suspendedAt),
        inArray(connections.endUserId, endUserIds),
      ))
      .groupBy(connections.endUserId)
    : []
  const connectionCounts = new Map(
    connectionCountRows
      .filter(row => row.endUserId)
      .map(row => [row.endUserId as string, row.total]),
  )
  const total = countRows?.[0]?.total ?? endUserRows.length

  return c.json({
    endUsers: endUserRows.map(eu => sanitizeEndUser(eu, connectionCounts.get(eu.id) ?? 0)),
    total,
  })
})

// GET /api/v1/end-users/:id — Get with connections
route.get('/api/v1/end-users/:id', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const [eu] = await db.select().from(endUsers)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .limit(1)
  if (!eu) return errorResponse(c, 404, 'End user not found', 'NOT_FOUND')

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, eu.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const userConnections = await db.select().from(connections)
    .where(and(
      eq(connections.orgId, orgId),
      eq(connections.workspaceId, eu.workspaceId),
      eq(connections.endUserId, id),
      isNull(connections.suspendedAt),
    ))

  return c.json({
    endUser: sanitizeEndUser(eu, userConnections.length),
    connections: userConnections.map(conn => ({
      id: conn.id,
      externalId: conn.externalId,
      displayName: conn.displayName,
      integrationName: conn.integrationName,
      type: conn.type,
      status: conn.status,
      scope: conn.scope,
      workspaceId: conn.workspaceId,
      endUserId: eu.externalId,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
    })),
  })
})

// PATCH /api/v1/end-users/:id — Update
route.patch('/api/v1/end-users/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionEndUserManagement(c); if (managerDenied) return managerDenied
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = updateEndUserSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [existing] = await db.select().from(endUsers)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .limit(1)
  if (!existing) return errorResponse(c, 404, 'End user not found', 'NOT_FOUND')

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const updates: Record<string, unknown> = { updatedAt: new Date() }
  if (parsed.data.displayName !== undefined) updates.displayName = parsed.data.displayName
  if (parsed.data.email !== undefined) updates.email = parsed.data.email
  if (parsed.data.metadata !== undefined) updates.metadata = parsed.data.metadata

  if (Object.keys(updates).length === 1) {
    return errorResponse(c, 400, 'No fields to update', 'NO_UPDATES')
  }

  const [updated] = await db.update(endUsers)
    .set(updates)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .returning()

  return c.json({ endUser: sanitizeEndUser(updated) })
})

// DELETE /api/v1/end-users/:id — Delete + cascade
route.delete('/api/v1/end-users/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionEndUserManagement(c); if (managerDenied) return managerDenied
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const [existing] = await db.select().from(endUsers)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .limit(1)
  if (!existing) return errorResponse(c, 404, 'End user not found', 'NOT_FOUND')

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const [boundEndpoint] = await db.select({ id: mcpServers.id }).from(mcpServers).where(and(
    eq(mcpServers.endUserId, id), eq(mcpServers.orgId, orgId), eq(mcpServers.isCanonical, true),
  )).limit(1)
  if (boundEndpoint) return errorResponse(c, 409, 'This end user is the default identity of an MCP Workspace endpoint. Explicitly change the endpoint identity before deleting the end user.', 'MCP_WORKSPACE_IDENTITY_IN_USE')

  // Use transaction to ensure atomicity
  const deletedConns = await db.transaction(async (tx) => {
    // Delete connections owned by this end user
    const conns = await tx.delete(connections)
      .where(eq(connections.endUserId, id))
      .returning()

    // Delete the end user
    await tx.delete(endUsers)
      .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))

    return conns
  })

  await revokeDeletedWakaTimeConnections(db, runtime.config.encryptionKey, deletedConns)

  const logPromise = logActivity(db, {
    orgId, type: 'end_user.deleted', resourceId: id, status: 'success',
    userId: c.get('userId'),
    workspaceId: existing.workspaceId,
    metadata: {
      source: requestSource,
      externalId: existing.externalId,
      displayName: existing.displayName,
      connectionsDeleted: deletedConns.length,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ deleted: true, id, connectionsDeleted: deletedConns.length })
})

// POST /api/v1/end-users/:id/connect-token — Generate portal URL
route.post('/api/v1/end-users/:id/connect-token', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json().catch(() => ({}))
  const parsed = connectTokenSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [eu] = await db.select().from(endUsers)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .limit(1)
  if (!eu) return errorResponse(c, 404, 'End user not found', 'NOT_FOUND')

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, eu.workspaceId)
  if (workspaceAccess) return workspaceAccess
  const capabilityDenied = await requireSessionEndUserCapability(c, { workspaceId: eu.workspaceId, endUserId: eu.id })
  if (capabilityDenied) return capabilityDenied

  const { integrationName, workspaceIntegrationId, expiresIn } = parsed.data
  const resolvedConfig = await resolveConnectTokenConfig(c, eu.workspaceId, { integrationName, workspaceIntegrationId })
  if ('response' in resolvedConfig) return resolvedConfig.response

  const expirySeconds = expiresIn || DEFAULT_EXPIRY_SECONDS
  const expiresAt = new Date(Date.now() + expirySeconds * 1000)

  const { plainToken, tokenHash } = await generateEndUserPortalToken()

  // Replace any previous active token
  await db.update(endUsers)
    .set({
      connectTokenHash: tokenHash,
      connectTokenConfig: resolvedConfig.connectTokenConfig,
      connectTokenExpiresAt: expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(endUsers.id, id))

  const connectUrl = `${config.publicUrl}/connect/portal?token=${encodeURIComponent(plainToken)}`

  return c.json({
    connectUrl,
    token: plainToken,
    expiresAt: expiresAt.toISOString(),
  })
})

// POST /api/v1/end-users/:id/invite — Email invitation
route.post('/api/v1/end-users/:id/invite', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = inviteEndUserSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [eu] = await db.select().from(endUsers)
    .where(and(eq(endUsers.id, id), eq(endUsers.orgId, orgId)))
    .limit(1)
  if (!eu) return errorResponse(c, 404, 'End user not found', 'NOT_FOUND')

  const workspaceAccess = await requireEndUserWorkspaceAccess(c, eu.workspaceId)
  if (workspaceAccess) return workspaceAccess
  const capabilityDenied = await requireSessionEndUserCapability(c, { workspaceId: eu.workspaceId, endUserId: eu.id })
  if (capabilityDenied) return capabilityDenied

  const { email, integrationName, workspaceIntegrationId, expiresIn } = parsed.data
  const resolvedConfig = await resolveConnectTokenConfig(c, eu.workspaceId, { integrationName, workspaceIntegrationId })
  if ('response' in resolvedConfig) return resolvedConfig.response

  // ATOMIC: Check and increment email quota (increment happens FIRST to prevent race)
  if (isBillingEnforced(config)) {
    const plan = await getOrgPlan(db, runtime.cache, orgId)
    const limits = getPlanLimits(plan)
    const emailQuota = await checkAndIncrementEmailQuota(runtime.cache, orgId, limits)
    enqueueBillingLimitWarning(runtime, {
      orgId,
      metric: 'emailsPerDay',
      metricLabel: 'Daily emails',
      current: emailQuota.current,
      limit: emailQuota.limit,
      planName: plan,
    })
    if (!emailQuota.allowed) {
      return errorResponse(c, 429, `Daily email limit reached (${emailQuota.current}/${emailQuota.limit})`, 'EMAIL_RATE_LIMITED')
    }
  }

  const expirySeconds = expiresIn || DEFAULT_EXPIRY_SECONDS
  const expiresAt = new Date(Date.now() + expirySeconds * 1000)

  const { plainToken, tokenHash } = await generateEndUserPortalToken()

  // Update email + token on end user
  await db.update(endUsers)
    .set({
      email,
      connectTokenHash: tokenHash,
      connectTokenConfig: resolvedConfig.connectTokenConfig,
      connectTokenExpiresAt: expiresAt,
      updatedAt: new Date(),
    })
    .where(eq(endUsers.id, id))

  const connectUrl = `${config.publicUrl}/connect/portal?token=${encodeURIComponent(plainToken)}`

  // Look up workspace name for email
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces)
    .where(eq(workspaces.id, eu.workspaceId)).limit(1)

  const emailContent = endUserInviteEmail({
    connectUrl,
    integrationName: resolvedConfig.integrationName,
    workspaceName: ws?.name,
    expiresInDays: Math.ceil(expirySeconds / 86400),
  })

  let emailSent = false
  try {
    await sendEmail(config.emailProvider, {
      to: email,
      subject: emailContent.subject,
      html: emailContent.html,
    }, { from: config.emailFrom })
    emailSent = true
  } catch (err) {
    console.error('[EndUser Invite] Email send failed:', err instanceof Error ? err.message : err)
  }

  return c.json({
    connectUrl,
    token: plainToken,
    expiresAt: expiresAt.toISOString(),
    emailSent,
  })
})

// ── Portal Endpoints ──────────────────────────────────────────────────

// GET /connect/portal — Serve portal HTML page
route.get('/connect/portal', (c: AppContext) => {
  const runtime = c.get('runtime')
  return c.html(renderPortalPage(runtime.config.publicUrl))
})

// POST /api/v1/end-users/portal/init — Validate token, return integrations + status
route.post('/api/v1/end-users/portal/init', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const { token } = await c.req.json()

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')

  const loaded = await loadEndUserForPortalToken(c, token)
  if (loaded instanceof Response) return loaded
  const { eu, tokenConfig } = loaded

  // Load workspace name
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces)
    .where(eq(workspaces.id, eu.workspaceId)).limit(1)

  // Load workspace integrations
  const pis = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, eu.workspaceId))
    .orderBy(workspaceIntegrations.sortOrder)

  // Check connection status per integration
  const userConnections = await db.select().from(connections)
    .where(eq(connections.endUserId, eu.id))

  // If single integration mode, filter to that configured integration.
  const filteredPIs = await filterConnectableWorkspaceIntegrations(pis, tokenConfig)
	  const integrations = await Promise.all(filteredPIs.map(async (pi) => {
	    const metadata = await getIntegrationMetadata(pi.integrationName)
	    const authConfig = await getIntegrationAuthConfig(pi.integrationName, pi.authMethodKey)
	    const scopedExternalIds = endUserPortalConnectionExternalIds(eu, pi)
	    const connected = userConnections.some(conn =>
	      conn.integrationName === pi.integrationName &&
	      scopedExternalIds.includes(conn.externalId) &&
	      (!pi.authMethodKey || conn.authMethodKey === pi.authMethodKey),
	    )
	    return {
	      name: pi.integrationName,
	      workspaceIntegrationId: pi.id,
	      alias: pi.alias,
	      displayName: pi.displayName || metadata?.displayName || pi.integrationName,
	      logoUrl: metadata?.logoUrl || null,
	      authMethodKey: authConfig?.key || pi.authMethodKey || null,
	      authType: authConfig?.type || null,
	      connected,
	    }
	  }))

  return c.json({
    endUser: {
      displayName: eu.displayName,
      email: eu.email,
    },
    workspaceName: ws?.name || null,
    integrations,
    singleIntegration: !!(tokenConfig?.workspaceIntegrationId || tokenConfig?.integrationName),
  })
})

// POST /api/v1/end-users/portal/start-connect — Create connect session for one integration
route.post('/api/v1/end-users/portal/start-connect', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const { token, integrationName, workspaceIntegrationId } = await c.req.json()

  if (!token) return errorResponse(c, 400, 'Token required', 'MISSING_TOKEN')
  if (!integrationName && !workspaceIntegrationId) {
    return errorResponse(c, 400, 'integrationName or workspaceIntegrationId required', 'MISSING_INTEGRATION')
  }

  const loaded = await loadEndUserForPortalToken(c, token)
  if (loaded instanceof Response) return loaded
  const { eu, tokenConfig } = loaded

  // Verify this token can start a connection for a configured workspace integration.
  const pis = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, eu.workspaceId))
  const allowedIntegrations = await filterConnectableWorkspaceIntegrations(pis, tokenConfig)
  const selectedIntegration = workspaceIntegrationId
    ? allowedIntegrations.find(pi => pi.id === workspaceIntegrationId)
    : allowedIntegrations.find(pi => pi.integrationName === integrationName)
  if (!selectedIntegration || (integrationName && selectedIntegration.integrationName !== integrationName)) {
    return errorResponse(c, 403, 'Integration is not allowed for this connect token', 'INTEGRATION_NOT_ALLOWED')
  }

  // Connection quota check before minting a hosted connect session
  const quota = await checkResourceQuota(db, runtime.cache, eu.orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId: eu.orgId,
    metric: 'connections',
    metricLabel: 'Connections',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `Connection limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  // Create a connect session using the existing flow
  const selectedIntegrationName = selectedIntegration.integrationName
  const authConfig = await getIntegrationAuthConfig(selectedIntegrationName, selectedIntegration.authMethodKey)
  let oauthAppId: string | undefined
  let oauthAppMode: OAuthAppMode | undefined
  if (authConfig?.type.includes('OAUTH2')) {
    oauthAppMode = (selectedIntegration.oauthAppId ? 'custom' : (selectedIntegration.oauthAppMode as OAuthAppMode | null)) || 'weavz_managed'
    const appResolution = await resolveOAuthAppIdForConnect(runtime, eu.orgId, selectedIntegrationName, oauthAppMode, selectedIntegration.oauthAppId || undefined)
    if ('error' in appResolution) return oauthResolutionErrorResponse(c, appResolution.error)
    oauthAppId = appResolution.oauthAppId
  }

  const externalId = workspaceIntegrationUserConnectionExternalId({ endUserId: eu.id, workspaceIntegrationId: selectedIntegration.id })
  const result = await createConnectSession(db, {
    orgId: eu.orgId,
    workspaceId: eu.workspaceId,
    workspaceIntegrationId: selectedIntegration.id,
    integrationName: selectedIntegrationName,
    authMethodKey: authConfig?.key || selectedIntegration.authMethodKey || undefined,
    connectionName: `${selectedIntegration.displayName || selectedIntegration.alias || selectedIntegrationName} (${eu.displayName || eu.externalId || eu.id})`,
    externalId,
    endUserId: eu.id,
    scope: 'USER',
    oauthAppMode,
    oauthAppId,
    publicUrl: config.publicUrl,
  })

  return c.json({
    token: result.token,
    connectUrl: result.connectUrl,
  })
})

export default route
