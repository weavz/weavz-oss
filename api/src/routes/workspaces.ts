import { Hono } from 'hono'
import { paginationQuerySchema } from '../schemas/pagination'
import { workspaces, mcpServers, connections, inputPartials, workspaceIntegrations, computerSessions } from '@weavz/core/db'
import { eq, and, isNull, sql, inArray } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { cleanupWorkspaceStorage } from '@weavz/core/storage'
import { deleteWorkspaceWithConnections } from '../lib/connections/delete-workspace'
import { revokeDeletedWakaTimeConnections } from '@weavz/core/connections'
import { checkWorkspaceAccess, getAllowedWorkspaceIds, requireOrgScope } from '@weavz/core/auth'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { getIntegrationMetadata, getIntegrationRetirement } from '@weavz/core/integrations'
import { connectionTypeMatchesAuthMethod, isOAuth2IntegrationAuthType, type OAuthAppMode } from '@weavz/core/types'
import { normalizeWorkspaceIntegrationSettings } from '@weavz/core/workspace-integration-settings'
import { resolveOAuthAppIdForConnect } from '../lib/connect/oauth-app-policy'
import { createWorkspaceSchema, addWorkspaceIntegrationSchema, updateWorkspaceIntegrationSchema, updateWorkspaceSchema, SLUG_REGEX } from '../schemas/workspaces'
import { syncWorkspaceIntegrationToServers } from '../lib/workspace-sync'
import { getBearerEnabledServersForWorkspace, getBearerServerBlockMessage, isBearerCompatibleWorkspaceIntegration } from '../lib/mcp/auth-mode'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import { endComputerSession } from '../lib/computer-control/session-manager'
import { requireSessionManager } from '../lib/approvals/management'
import { requireSessionSameOrigin } from '../lib/connections/session-authority'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, isUniqueViolation, requiredUuidParam, zodErrorDetails } from './_helpers'

import { ensureWorkspaceMcpServer, workspaceWithMcp } from '../lib/mcp/workspace-server'

const route = new Hono<AppBindings>()

type AuthSelectionResult =
  | {
    ok: true
    integrationRequiresAuth: boolean
    authOption: { key: string; type: string } | null
    authMethodKey: string | null
    oauthAppMode: OAuthAppMode | null
    oauthAppId: string | null
  }
  | { ok: false; response: Response }

async function resolveWorkspaceAuthSelection(c: AppContext, params: {
  integrationName: string
  requestedAuthMethodKey?: string | null
  requestedOAuthAppMode?: OAuthAppMode | null
  requestedOAuthAppId?: string | null
}): Promise<AuthSelectionResult> {
  const runtime = c.get('runtime')
  const orgId = c.get('orgId')
  const integrationMeta = await getIntegrationMetadata(params.integrationName)
  if (!integrationMeta) {
    return { ok: false, response: errorResponse(c, 400, `Integration '${params.integrationName}' not found`, 'INVALID_INTEGRATION') }
  }

  const authOptions = integrationMeta.authOptions.filter(option => option.type !== 'NONE')
  if (authOptions.length === 0) {
    if (params.requestedAuthMethodKey || params.requestedOAuthAppMode || params.requestedOAuthAppId) {
      return { ok: false, response: errorResponse(c, 400, `Integration '${params.integrationName}' does not use auth selection`, 'AUTH_NOT_SUPPORTED') }
    }
    return {
      ok: true,
      integrationRequiresAuth: false,
      authOption: null,
      authMethodKey: null,
      oauthAppMode: null,
      oauthAppId: null,
    }
  }

  if (authOptions.length > 1 && !params.requestedAuthMethodKey) {
    return { ok: false, response: errorResponse(c, 400, 'authMethodKey is required when an integration has multiple auth methods', 'AUTH_METHOD_REQUIRED') }
  }

  const authOption = params.requestedAuthMethodKey
    ? authOptions.find(option => option.key === params.requestedAuthMethodKey)
    : authOptions[0]
  if (!authOption) {
    return { ok: false, response: errorResponse(c, 400, `Unknown authMethodKey '${params.requestedAuthMethodKey}' for '${params.integrationName}'`, 'INVALID_AUTH_METHOD') }
  }

  if (!isOAuth2IntegrationAuthType(authOption.type)) {
    if (params.requestedOAuthAppMode || params.requestedOAuthAppId) {
      return { ok: false, response: errorResponse(c, 400, 'oauthAppMode and oauthAppId can only be used with OAuth auth methods', 'INVALID_OAUTH_APP') }
    }
    return {
      ok: true,
      integrationRequiresAuth: true,
      authOption,
      authMethodKey: authOption.key,
      oauthAppMode: null,
      oauthAppId: null,
    }
  }

  const oauthAppMode = params.requestedOAuthAppId ? 'custom' : (params.requestedOAuthAppMode || 'weavz_managed')
  const resolution = await resolveOAuthAppIdForConnect(runtime, orgId, params.integrationName, oauthAppMode, params.requestedOAuthAppId || undefined)
  if ('error' in resolution) {
    return { ok: false, response: errorResponse(c, resolution.error.status, resolution.error.error, resolution.error.code, resolution.error.details) }
  }

  return {
    ok: true,
    integrationRequiresAuth: true,
    authOption,
    authMethodKey: authOption.key,
    oauthAppMode,
    oauthAppId: oauthAppMode === 'custom' ? resolution.oauthAppId || null : null,
  }
}

function connectionMatchesAuthSelection(conn: typeof connections.$inferSelect, authOption: { key: string; type: string } | null): boolean {
  if (!authOption) return false
  return connectionTypeMatchesAuthMethod(conn.type, authOption)
    && (!conn.authMethodKey || conn.authMethodKey === authOption.key)
}

route.post('/api/v1/workspaces', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createWorkspaceSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const { name } = parsed.data
  const slug = parsed.data.slug || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'workspace'}-${crypto.randomUUID().slice(0, 8)}`

  const quota = await checkResourceQuota(db, cache, orgId, 'workspaces', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'workspaces',
    metricLabel: 'Workspaces',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `Workspace limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  try {
    const workspace = await db.transaction(async tx => {
      const [created] = await tx.insert(workspaces).values({ orgId, name, slug }).returning()
      const server = await ensureWorkspaceMcpServer(tx, { orgId, workspaceId: created.id, createdBy: c.get('userId') })
      return workspaceWithMcp(created, server, config.publicUrl)
    })
    return c.json({ workspace }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Workspace slug already exists in this org', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/workspaces', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const includeSuspended = c.req.query('includeSuspended') === 'true'
  const pagination = paginationQuerySchema.safeParse(c.req.query())
  if (!pagination.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(pagination.error))
  const { limit, offset } = pagination.data

  const allowedIds = getAllowedWorkspaceIds(c.get('authContext'))
  const scopeFilter = allowedIds
    ? allowedIds.length === 0
      ? sql`1 = 0`
      : sql`${workspaces.id} IN (${sql.join(allowedIds.map(id => sql`${id}`), sql`, `)})`
    : undefined

  const whereClause = and(
    eq(workspaces.orgId, orgId),
    includeSuspended ? undefined : isNull(workspaces.suspendedAt),
    scopeFilter,
  )

  const [results, countRows] = await Promise.all([
    db.select().from(workspaces)
      .where(whereClause)
      .orderBy(workspaces.createdAt, workspaces.id)
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)::int` })
      .from(workspaces)
      .where(whereClause),
  ])
  const total = countRows?.[0]?.total ?? results.length

  const servers = results.length ? await db.select().from(mcpServers).where(and(
    eq(mcpServers.orgId, orgId), eq(mcpServers.isCanonical, true),
    inArray(mcpServers.workspaceId, results.map(workspace => workspace.id)),
  )) : []
  const byWorkspace = new Map(servers.map(server => [server.workspaceId, server]))
  return c.json({ workspaces: results.map(workspace => {
    const server = byWorkspace.get(workspace.id)
    return server ? workspaceWithMcp(workspace, server, runtime.config.publicUrl) : { ...workspace, mcpServer: null }
  }), total })
})

route.get('/api/v1/workspaces/:id', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), id)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, id), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!workspace) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')
  const [server] = await db.select().from(mcpServers).where(and(
    eq(mcpServers.orgId, orgId), eq(mcpServers.workspaceId, workspace.id), eq(mcpServers.isCanonical, true),
  )).limit(1)
  return c.json({ workspace: server ? workspaceWithMcp(workspace, server, runtime.config.publicUrl) : { ...workspace, mcpServer: null } })
})

route.patch('/api/v1/workspaces/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = updateWorkspaceSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), id)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const [existing] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, id), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!existing) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  const updates: Record<string, unknown> = { updatedAt: new Date() }
  if (parsed.data.name !== undefined) updates.name = parsed.data.name
  if (parsed.data.slug !== undefined) updates.slug = parsed.data.slug

  if (Object.keys(updates).length === 1) {
    return errorResponse(c, 400, 'No fields to update', 'NO_UPDATES')
  }

  if (parsed.data.slug && parsed.data.slug !== existing.slug) {
    const [dup] = await db.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.orgId, orgId), eq(workspaces.slug, parsed.data.slug)))
      .limit(1)
    if (dup) return errorResponse(c, 409, 'Workspace slug already exists in this org', 'DUPLICATE')
  }

  try {
    const workspace = await db.transaction(async tx => {
      const [updated] = await tx.update(workspaces)
        .set(updates)
        .where(and(eq(workspaces.id, id), eq(workspaces.orgId, orgId)))
        .returning()
      if (!updated) return null
      // Keep automatically named endpoints aligned; preserve deliberately custom
      // endpoint titles and every legacy compatibility connection.
      if (parsed.data.name !== undefined) await tx.update(mcpServers).set({ name: updated.name, updatedAt: new Date() }).where(and(
        eq(mcpServers.orgId, orgId), eq(mcpServers.workspaceId, id), eq(mcpServers.isCanonical, true), eq(mcpServers.name, existing.name),
      ))
      const [server] = await tx.select().from(mcpServers).where(and(
        eq(mcpServers.orgId, orgId), eq(mcpServers.workspaceId, id), eq(mcpServers.isCanonical, true),
      )).limit(1)
      return server ? workspaceWithMcp(updated, server, runtime.config.publicUrl) : { ...updated, mcpServer: null }
    })
    return workspace ? c.json({ workspace }) : errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Workspace slug already exists in this org', 'DUPLICATE')
    throw error
  }
})

route.delete('/api/v1/workspaces/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), id)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const result = await deleteWorkspaceWithConnections(db, orgId, id)
  if (!result.deleted) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')
  await revokeDeletedWakaTimeConnections(db, runtime.config.encryptionKey, result.connections)

  const cleanupPromise = cleanupWorkspaceStorage(runtime, orgId, id).catch((error) => {
    console.error(`[Workspace] Storage cleanup failed for ${id}:`, error)
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(cleanupPromise)
  else await cleanupPromise

  return c.json({ deleted: true, id })
})

// ── Workspace Integrations ────────────────────────────────────────────

route.get('/api/v1/workspaces/:workspaceId/integrations', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const workspaceId = requiredUuidParam(c, 'workspaceId')

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!workspace) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  const results = await db.select({
    integration: workspaceIntegrations,
    connectionStatus: connections.status,
    connectionDisplayName: connections.displayName,
    connectionExternalId: connections.externalId,
  }).from(workspaceIntegrations)
    .leftJoin(connections, eq(workspaceIntegrations.connectionId, connections.id))
    .where(eq(workspaceIntegrations.workspaceId, workspaceId))
    .orderBy(workspaceIntegrations.sortOrder)

  return c.json({
    integrations: results.map(r => ({
      ...r.integration,
      connectionStatus: r.connectionStatus || null,
      connectionDisplayName: r.connectionDisplayName || null,
      connectionExternalId: r.connectionExternalId || null,
    })),
    total: results.length,
  })
})

route.post('/api/v1/workspaces/:workspaceId/integrations', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  if (c.get('authContext')?.authMethod === 'session') { const csrf = requireSessionSameOrigin(c); if (csrf) return csrf }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const workspaceId = requiredUuidParam(c, 'workspaceId')
  const body = await c.req.json()
  const parsed = addWorkspaceIntegrationSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const retirement = getIntegrationRetirement(parsed.data.integrationName)
  if (retirement) return errorResponse(c, 400, `${retirement.reason} Existing configurations remain supported.`, 'INTEGRATION_RETIRED', { replacement: retirement.replacement ?? null })

  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!workspace) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  const { integrationName, connectionStrategy, connectionId, displayName, enabledActions, sortOrder } = parsed.data
  const alias = parsed.data.alias || integrationName
  let settings: ReturnType<typeof normalizeWorkspaceIntegrationSettings>
  try {
    settings = normalizeWorkspaceIntegrationSettings(integrationName, parsed.data.settings)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return errorResponse(c, 400, message, 'VALIDATION_ERROR')
  }

  const integrationMeta = await getIntegrationMetadata(integrationName)
  if (!integrationMeta) return errorResponse(c, 400, `Integration '${integrationName}' not found`, 'INVALID_INTEGRATION')
  const authSelection = await resolveWorkspaceAuthSelection(c, {
    integrationName,
    requestedAuthMethodKey: parsed.data.authMethodKey,
    requestedOAuthAppMode: parsed.data.oauthAppMode,
    requestedOAuthAppId: parsed.data.oauthAppId,
  })
  if (!authSelection.ok) return authSelection.response
  const { integrationRequiresAuth, authOption, authMethodKey, oauthAppMode, oauthAppId } = authSelection

  if (enabledActions) {
    for (const actionName of enabledActions) {
      if (!integrationMeta.actions[actionName]) {
        return errorResponse(c, 400, `Action '${actionName}' not found on integration '${integrationName}'`, 'INVALID_ACTION')
      }
    }
  }

  if (connectionId) {
    const [conn] = await db.select().from(connections)
      .where(and(eq(connections.id, connectionId), eq(connections.orgId, orgId)))
      .limit(1)
    if (!conn) return errorResponse(c, 400, 'Connection not found in this org', 'INVALID_CONNECTION')
    if (conn.integrationName !== integrationName) {
      return errorResponse(c, 400, `Connection is for '${conn.integrationName}', not '${integrationName}'`, 'CONNECTION_MISMATCH')
    }
    if (conn.workspaceId && conn.workspaceId !== workspaceId) {
      return errorResponse(c, 400, 'Connection belongs to a different workspace', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (conn.endUserId) {
      return errorResponse(c, 400, 'End-user scoped connections cannot be used as workspace integration fallbacks', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (!connectionMatchesAuthSelection(conn, authOption)) {
      return errorResponse(c, 400, 'Connection auth method does not match this workspace integration auth method', 'CONNECTION_AUTH_METHOD_MISMATCH')
    }
  }

  if (!integrationRequiresAuth && connectionId) {
    return errorResponse(c, 400, `Integration '${integrationName}' does not use connections`, 'CONNECTION_NOT_SUPPORTED')
  }
  if (integrationRequiresAuth && connectionStrategy === 'fixed' && !connectionId) {
    return errorResponse(c, 400, 'Fixed strategy requires a connection', 'CONNECTION_REQUIRED')
  }
  if (connectionStrategy === 'per_user' && connectionId) {
    return errorResponse(c, 400, 'Per-user strategy cannot have a fixed connection', 'INVALID_STRATEGY')
  }

  if (integrationRequiresAuth && !isBearerCompatibleWorkspaceIntegration({ connectionStrategy, connectionId: connectionId || null })) {
    const bearerServers = await getBearerEnabledServersForWorkspace(db, workspaceId)
    if (bearerServers.length > 0) {
      return errorResponse(
        c,
        409,
        getBearerServerBlockMessage(bearerServers.map(server => server.name)),
        'MCP_BEARER_BLOCKS_PER_USER',
        { servers: bearerServers },
      )
    }
  }

  const fallbackMissing = connectionStrategy === 'per_user_with_fallback' && !connectionId

  try {
	    const [result] = await db.insert(workspaceIntegrations).values({
	      workspaceId, integrationName, alias,
	      authMethodKey,
	      oauthAppMode,
	      oauthAppId,
	      connectionStrategy,
	      connectionId: connectionId || null,
      displayName: displayName || null,
      enabledActions: enabledActions || null,
      settings,
      sortOrder: sortOrder || 0,
    }).returning()

    // Auto-sync to MCP servers in this workspace
    const syncPromise = syncWorkspaceIntegrationToServers(db, result)
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(syncPromise)
    else syncPromise.catch(e => console.error('[Workspace Sync] Add failed:', e))

    return c.json({ integration: result, ...(fallbackMissing ? { fallbackMissing: true } : {}) }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, `Alias '${alias}' already exists on this workspace`, 'DUPLICATE')
    throw error
  }
})

route.patch('/api/v1/workspaces/:workspaceId/integrations/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  if (c.get('authContext')?.authMethod === 'session') { const csrf = requireSessionSameOrigin(c); if (csrf) return csrf }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const workspaceId = requiredUuidParam(c, 'workspaceId')
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = updateWorkspaceIntegrationSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!workspace) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  const [existing] = await db.select().from(workspaceIntegrations)
    .where(and(eq(workspaceIntegrations.id, id), eq(workspaceIntegrations.workspaceId, workspaceId)))
    .limit(1)
  if (!existing) return errorResponse(c, 404, 'Workspace integration not found', 'NOT_FOUND')

  const updates: Record<string, unknown> = { updatedAt: new Date() }
  if (parsed.data.alias !== undefined) updates.alias = parsed.data.alias
  const authMethodKeyChanged = parsed.data.authMethodKey !== undefined && parsed.data.authMethodKey !== existing.authMethodKey
  const requestedAuthMethodKey = parsed.data.authMethodKey ?? existing.authMethodKey ?? undefined
  const requestedOAuthAppMode = parsed.data.oauthAppMode === undefined
    ? (authMethodKeyChanged ? undefined : existing.oauthAppMode as OAuthAppMode | null)
    : parsed.data.oauthAppMode
  const requestedOAuthAppId = parsed.data.oauthAppId === undefined
    ? (parsed.data.oauthAppMode === 'weavz_managed' || authMethodKeyChanged ? null : existing.oauthAppId)
    : parsed.data.oauthAppId
  const authSelection = await resolveWorkspaceAuthSelection(c, {
    integrationName: existing.integrationName,
    requestedAuthMethodKey,
    requestedOAuthAppMode,
    requestedOAuthAppId,
  })
  if (!authSelection.ok) return authSelection.response
  const { integrationRequiresAuth, authOption, authMethodKey, oauthAppMode, oauthAppId } = authSelection

  if (authMethodKey !== existing.authMethodKey) updates.authMethodKey = authMethodKey
  if (oauthAppMode !== existing.oauthAppMode) updates.oauthAppMode = oauthAppMode
  if (oauthAppId !== existing.oauthAppId) updates.oauthAppId = oauthAppId
  if (parsed.data.connectionStrategy !== undefined) updates.connectionStrategy = parsed.data.connectionStrategy
  if (parsed.data.connectionId !== undefined) updates.connectionId = parsed.data.connectionId
  if (parsed.data.displayName !== undefined) updates.displayName = parsed.data.displayName
  if (parsed.data.enabledActions !== undefined) updates.enabledActions = parsed.data.enabledActions
  if (parsed.data.settings !== undefined) {
    try {
      updates.settings = normalizeWorkspaceIntegrationSettings(existing.integrationName, parsed.data.settings)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return errorResponse(c, 400, message, 'VALIDATION_ERROR')
    }
  }
  if (parsed.data.sortOrder !== undefined) updates.sortOrder = parsed.data.sortOrder

  if (Object.keys(updates).length === 1) {
    return errorResponse(c, 400, 'No fields to update', 'NO_UPDATES')
  }

  const newStrategy = (updates.connectionStrategy as string) || existing.connectionStrategy
  const newConnectionId = updates.connectionId !== undefined ? updates.connectionId as string | null : existing.connectionId
  const existingIntegrationMeta = await getIntegrationMetadata(existing.integrationName)
  if (!integrationRequiresAuth && updates.connectionId !== undefined && newConnectionId) {
    return errorResponse(c, 400, `Integration '${existing.integrationName}' does not use connections`, 'CONNECTION_NOT_SUPPORTED')
  }
  if (integrationRequiresAuth && newStrategy === 'fixed' && !newConnectionId) {
    return errorResponse(c, 400, 'Fixed strategy requires a connection', 'CONNECTION_REQUIRED')
  }
  if (newStrategy === 'per_user' && newConnectionId) {
    return errorResponse(c, 400, 'Per-user strategy cannot have a fixed connection', 'INVALID_STRATEGY')
  }

  if (integrationRequiresAuth && !isBearerCompatibleWorkspaceIntegration({
    connectionStrategy: newStrategy as typeof existing.connectionStrategy,
    connectionId: newConnectionId,
  })) {
    const bearerServers = await getBearerEnabledServersForWorkspace(db, workspaceId)
    if (bearerServers.length > 0) {
      return errorResponse(
        c,
        409,
        getBearerServerBlockMessage(bearerServers.map(server => server.name)),
        'MCP_BEARER_BLOCKS_PER_USER',
        { servers: bearerServers },
      )
    }
  }

  if (newConnectionId && typeof newConnectionId === 'string') {
    const [conn] = await db.select().from(connections)
      .where(and(eq(connections.id, newConnectionId), eq(connections.orgId, orgId)))
      .limit(1)
    if (!conn) return errorResponse(c, 400, 'Connection not found in this org', 'INVALID_CONNECTION')
    if (conn.integrationName !== existing.integrationName) {
      return errorResponse(c, 400, `Connection is for '${conn.integrationName}', not '${existing.integrationName}'`, 'CONNECTION_MISMATCH')
    }
    if (conn.workspaceId && conn.workspaceId !== workspaceId) {
      return errorResponse(c, 400, 'Connection belongs to a different workspace', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (conn.endUserId) {
      return errorResponse(c, 400, 'End-user scoped connections cannot be used as workspace integration fallbacks', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (!connectionMatchesAuthSelection(conn, authOption)) {
      return errorResponse(c, 400, 'Connection auth method does not match this workspace integration auth method', 'CONNECTION_AUTH_METHOD_MISMATCH')
    }
  }

  if (updates.enabledActions && Array.isArray(updates.enabledActions)) {
    const meta = existingIntegrationMeta
    if (meta) {
      for (const actionName of updates.enabledActions as string[]) {
        if (!meta.actions[actionName]) {
          return errorResponse(c, 400, `Action '${actionName}' not found on integration '${existing.integrationName}'`, 'INVALID_ACTION')
        }
      }
    }
  }

  try {
    const [result] = await db.update(workspaceIntegrations)
      .set(updates)
      .where(and(eq(workspaceIntegrations.id, id), eq(workspaceIntegrations.workspaceId, workspaceId)))
      .returning()

    if (!result) return errorResponse(c, 404, 'Workspace integration not found', 'NOT_FOUND')

    if (parsed.data.alias !== undefined && parsed.data.alias !== existing.alias) {
      await db.update(inputPartials)
        .set({ integrationAlias: result.alias, updatedAt: new Date() })
        .where(eq(inputPartials.workspaceIntegrationId, result.id))
    }

    // Auto-sync to MCP servers in this workspace
    const syncPromise = syncWorkspaceIntegrationToServers(db, result)
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(syncPromise)
    else syncPromise.catch(e => console.error('[Workspace Sync] Update failed:', e))

    return c.json({ integration: result })
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Alias already exists on this workspace', 'DUPLICATE')
    throw error
  }
})

route.delete('/api/v1/workspaces/:workspaceId/integrations/:id', requireOrg, async (c: AppContext) => {
  const managerDenied = requireSessionManager(c); if (managerDenied) return managerDenied
  if (c.get('authContext')?.authMethod === 'session') { const csrf = requireSessionSameOrigin(c); if (csrf) return csrf }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const workspaceId = requiredUuidParam(c, 'workspaceId')
  const id = requiredUuidParam(c, 'id')

  const accessCheck = checkWorkspaceAccess(c.get('authContext'), workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, 403, accessCheck.error, 'SCOPE_DENIED')

  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId)))
    .limit(1)
  if (!workspace) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  const activeComputerSessions = await db.select({ id: computerSessions.id })
    .from(computerSessions)
    .where(and(
      eq(computerSessions.workspaceIntegrationId, id),
      inArray(computerSessions.status, ['active', 'pending', 'paused']),
    ))
  for (const session of activeComputerSessions) {
    await endComputerSession(runtime, session.id)
  }

  // FK cascade on sourceWorkspaceIntegrationId handles MCP tool deletion automatically
  const result = await db.delete(workspaceIntegrations)
    .where(and(eq(workspaceIntegrations.id, id), eq(workspaceIntegrations.workspaceId, workspaceId)))
    .returning({ id: workspaceIntegrations.id })

  if (result.length === 0) return errorResponse(c, 404, 'Workspace integration not found', 'NOT_FOUND')
  return c.json({ deleted: true, id })
})

export default route
