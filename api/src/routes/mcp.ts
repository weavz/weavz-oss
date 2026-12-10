import { Hono } from 'hono'
import { resolveSessionExecutionEndUser } from '../lib/end-users/execution'
import { requireSessionEndUserCapability } from '../lib/end-users/authority'
import { paginationQuerySchema } from '../schemas/pagination'
import { mcpOAuthTokens, mcpOAuthAuthorizationCodes, mcpOAuthDeviceCodes, mcpConnectorProfiles, mcpServers, mcpServerTools, workspaces, endUsers, connections, type Database } from '@weavz/core/db'
import { eq, and, isNull, or, inArray, sql, desc } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { checkResourceQuota, checkSandboxQuota, incrementUsage, isBillingEnforced, SandboxQuotaExceededError } from '@weavz/core/billing'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { generateMcpOAuthAccessToken, handleMcpRequest, generateMcpToken, hashToken } from '../lib/mcp/protocol'
import type { ActionTrace } from '../lib/mcp/sandbox'
import { PartialScopeMismatchError, resolvePartials, validatePartialsForOperation } from '../lib/partials/resolve'
import { checkWorkspaceAccess, getAllowedWorkspaceIds, requireOrgScope } from '@weavz/core/auth'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { syncAllWorkspaceIntegrationsToServer } from '../lib/workspace-sync'
import { createCodeModeSandboxClient } from '../lib/sandbox/clients'
import { markSandboxDestroyed } from '../lib/sandbox/instances'
import { destroyCodeModeSandboxPool, replenishCodeModeSandboxPool } from '../lib/sandbox/code-mode-pool'
import { recordOperationSpan } from '../lib/observability/spans'
import { outboundHeaderRecordWithObservability } from '../lib/observability/propagation'
import { requestActivitySource } from '../lib/activity/source'
import { createMcpAccessTokenSchema, createMcpOAuthTokenSchema, createMcpServerSchema, addToolSchema, updateMcpServerSchema, INTEGRATION_ALIAS_REGEX } from '../schemas/mcp'
import {
  mergeMcpServerSettings,
  normalizeMcpServerSettings,
  parseCodeModeApprovalWaitOverride,
} from '../lib/mcp/settings'
import {
  allowsBearer,
  allowsOAuth,
  getBearerCompatibility,
  type McpAuthMode,
} from '../lib/mcp/auth-mode'
import { enqueueBillingLimitWarning, enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, isUniqueViolation, requiredParam, requiredUuidParam, zodErrorDetails } from './_helpers'

import { requireSessionManager } from '../lib/approvals/management'
import { claimWorkspaceMcpEndpoint, ensureWorkspaceMcpServer } from '../lib/mcp/workspace-server'

const route = new Hono<AppBindings>()
async function requireMcpManagement(c: AppContext, next: () => Promise<void>) {
  const denied = requireSessionManager(c)
  if (denied) return denied
  await next()
}

function codeActionMetadata(actions: ActionTrace[] | undefined) {
  if (!actions?.length) return undefined
  return actions.map(action => ({
    integrationName: action.integration,
    integrationAlias: action.integrationAlias || null,
    actionName: action.action,
    duration: action.duration,
    status: action.success ? 'success' : 'error',
    ...(action.error ? { error: action.error } : {}),
  }))
}

async function requireMcpWorkspaceAccess(
  c: AppContext,
  db: Database,
  orgId: string,
  workspaceId?: string | null,
): Promise<Response | null> {
  if (!workspaceId) {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    return scopeCheck.allowed ? null : errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  }
  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
  if (!accessCheck.allowed) {
    return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }
  return null
}

async function validateToolPartialIds(
  c: AppContext,
  db: Database,
  orgId: string,
  workspaceId: string | null,
  partialIds: unknown,
  integrationName: string,
  actionName: string,
  integrationAlias?: string | null,
): Promise<Response | null> {
  if (partialIds === undefined || partialIds === null) return null
  if (!Array.isArray(partialIds) || !partialIds.every((id) => typeof id === 'string')) {
    return errorResponse(c, 400, 'partialIds must be an array of strings or null', 'VALIDATION_ERROR')
  }
  if (partialIds.length === 0) return null
  if (!workspaceId) {
    return errorResponse(c, 400, 'partialIds require a workspace-scoped MCP server', 'PARTIAL_SCOPE_MISMATCH')
  }

  try {
    const partials = await resolvePartials(db, orgId, workspaceId, partialIds)
    validatePartialsForOperation(partials, integrationName, 'action', actionName, integrationAlias)
  } catch (err) {
    if (err instanceof PartialScopeMismatchError) {
      return errorResponse(c, 400, err.message, 'PARTIAL_MISMATCH')
    }
    const msg = err instanceof Error ? err.message : String(err)
    return errorResponse(c, 404, msg, 'PARTIAL_NOT_FOUND')
  }

  return null
}

function mcpEndpoint(publicUrl: string, serverId: string): string {
  return `${publicUrl}/mcp/srv_${serverId}`
}

function defaultMcpScopes(mode?: 'TOOLS' | 'CODE' | null): string[] {
  return mode === 'CODE' ? ['mcp:tools', 'mcp:code'] : ['mcp:tools']
}

function validateMcpScopes(scopes: string[] | undefined, mode?: 'TOOLS' | 'CODE' | null): string[] | null {
  if (!scopes?.length) return defaultMcpScopes(mode)
  const allowed = new Set(defaultMcpScopes(mode))
  const deduped = Array.from(new Set(scopes))
  return deduped.every(scope => allowed.has(scope)) ? deduped : null
}

function shapeMcpServerForResponse<T extends {
  id: string
  bearerTokenHash?: string | null
  legacySetupAvailable?: boolean
  authMode?: McpAuthMode
  endUserAccess?: 'restricted' | 'open'
  endUserExternalId?: string | null
  settings?: unknown
}>(
  server: T,
  publicUrl: string,
  endUserExternalId?: string | null,
) {
  const { legacySetupAvailable: _legacySetupAvailable, bearerTokenHash: _bearerTokenHash, endUserExternalId: _external, ...safeServer } = server
  const authMode = (server.authMode || 'oauth') as McpAuthMode
  return {
    ...safeServer,
    authMode,
    endUserAccess: server.endUserAccess || 'restricted',
    settings: normalizeMcpServerSettings(server.settings),
    auth: {
      oauthEnabled: allowsOAuth(authMode),
      bearerEnabled: allowsBearer(authMode) && !!server.bearerTokenHash,
      staticBearerEnabled: allowsBearer(authMode) && !!server.bearerTokenHash,
      endUserBearerTokensEnabled: allowsBearer(authMode),
      accessTokensEnabled: allowsBearer(authMode),
    },
    endUserId: endUserExternalId ?? server.endUserExternalId ?? null,
    mcpEndpoint: mcpEndpoint(publicUrl, server.id),
  }
}

// ============================================================================
// MCP SERVERS API
// ============================================================================

// The old two-step workspace/create-server flow may configure a newly prepared,
// unused endpoint once. Used and migrated endpoints are never overwritten.
route.post('/api/v1/mcp/servers', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const parsed = createMcpServerSchema.safeParse(await c.req.json())
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const data = parsed.data
  const access = await requireMcpWorkspaceAccess(c, runtime.db, orgId, data.workspaceId)
  if (access) return access
  let requestedPrincipal: string | null = null
  if (data.endUserId !== undefined) {
    const [endUser] = await runtime.db.select({ id: endUsers.id }).from(endUsers).where(and(
      eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, data.workspaceId), eq(endUsers.externalId, data.endUserId),
    )).limit(1)
    if (!endUser) return errorResponse(c, 404, 'End user not found', 'END_USER_NOT_FOUND')
    requestedPrincipal = endUser.id
  }
  const denied = await requireSessionEndUserCapability(c, { workspaceId: data.workspaceId, endUserId: requestedPrincipal })
  if (denied) return denied
  const result = await runtime.db.transaction(async tx => {
    const primary = await ensureWorkspaceMcpServer(tx, { orgId, workspaceId: data.workspaceId, createdBy: c.get('userId') })
    const [current] = await tx.select().from(mcpServers).where(eq(mcpServers.id, primary.id)).for('update').limit(1)
    const changed = (data.mode !== undefined && data.mode !== current.mode)
      || (data.authMode !== undefined && data.authMode !== current.authMode)
      || (data.endUserAccess !== undefined && data.endUserAccess !== current.endUserAccess)
      || (data.endUserId !== undefined && requestedPrincipal !== current.endUserId)
      || (data.description !== undefined && data.description !== current.description)
      || (data.settings !== undefined && JSON.stringify(normalizeMcpServerSettings(data.settings)) !== JSON.stringify(normalizeMcpServerSettings(current.settings)))
    if (!current.legacySetupAvailable) return { server: current, conflict: changed, configured: false, bearerToken: null }
    // Auth issuance also claims this flag in the database, sharing the row lock.
    // This check defends imported records and installations without the triggers.
    const bound = [
      await tx.select({ id: mcpOAuthTokens.id }).from(mcpOAuthTokens).where(eq(mcpOAuthTokens.mcpServerId, current.id)).limit(1),
      await tx.select({ id: mcpOAuthAuthorizationCodes.id }).from(mcpOAuthAuthorizationCodes).where(eq(mcpOAuthAuthorizationCodes.mcpServerId, current.id)).limit(1),
      await tx.select({ id: mcpOAuthDeviceCodes.id }).from(mcpOAuthDeviceCodes).where(eq(mcpOAuthDeviceCodes.mcpServerId, current.id)).limit(1),
      await tx.select({ id: mcpConnectorProfiles.id }).from(mcpConnectorProfiles).where(eq(mcpConnectorProfiles.mcpServerId, current.id)).limit(1),
    ]
    if (bound.some(rows => rows.length)) {
      await tx.update(mcpServers).set({ legacySetupAvailable: false }).where(eq(mcpServers.id, current.id))
      return { server: current, conflict: changed, configured: false, bearerToken: null }
    }
    const authMode = data.authMode || 'oauth'
    let bearerToken: string | null = null
    if (allowsBearer(authMode)) {
      const compatibility = await getBearerCompatibility(tx, data.workspaceId)
      if (compatibility.compatible || requestedPrincipal) bearerToken = generateMcpToken()
    }
    const [server] = await tx.update(mcpServers).set({
      name: data.name, description: data.description ?? null, mode: data.mode || 'TOOLS',
      authMode, endUserAccess: data.endUserAccess || 'restricted', allowWorkspaceMembers: false,
      settings: normalizeMcpServerSettings(data.settings), endUserId: requestedPrincipal,
      bearerTokenHash: bearerToken ? await hashToken(bearerToken) : null,
      legacySetupAvailable: false, updatedAt: new Date(),
    }).where(eq(mcpServers.id, current.id)).returning()
    return { server, conflict: false, configured: true, bearerToken }
  })
  if (result.conflict) return errorResponse(c, 409,
    'This MCP Workspace already has an endpoint. Update its configuration explicitly instead of creating another server.',
    'MCP_WORKSPACE_ALREADY_CONFIGURED', { serverId: result.server.id, mcpEndpoint: mcpEndpoint(runtime.config.publicUrl, result.server.id) })
  const [principal] = result.server.endUserId ? await runtime.db.select({ externalId: endUsers.externalId }).from(endUsers)
    .where(and(eq(endUsers.id, result.server.endUserId), eq(endUsers.workspaceId, data.workspaceId), eq(endUsers.orgId, orgId))).limit(1) : []
  return c.json({ server: shapeMcpServerForResponse(result.server, runtime.config.publicUrl, principal?.externalId),
    ...(result.bearerToken ? { bearerToken: result.bearerToken } : {}),
    mcpEndpoint: mcpEndpoint(runtime.config.publicUrl, result.server.id) }, result.configured ? 201 : 200)
})

route.get('/api/v1/mcp/servers', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const includeSuspended = c.req.query('includeSuspended') === 'true'
  const pagination = paginationQuerySchema.safeParse(c.req.query())
  if (!pagination.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(pagination.error))
  const { limit, offset } = pagination.data
  const workspaceId = c.req.query('workspaceId')

  if (workspaceId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return errorResponse(c, 400, 'workspaceId must be a valid UUID', 'VALIDATION_ERROR')
  }
  if (workspaceId) {
    const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, workspaceId)
    if (workspaceAccess) return workspaceAccess
  }

  const allowedIds = getAllowedWorkspaceIds(c.get('authContext'))
  const scopeFilter = allowedIds ? inArray(mcpServers.workspaceId, allowedIds) : undefined

  const whereClause = and(
    eq(mcpServers.orgId, orgId),
    includeSuspended ? undefined : isNull(mcpServers.suspendedAt),
    workspaceId ? eq(mcpServers.workspaceId, workspaceId) : undefined,
    scopeFilter,
  )

  const [servers, countRows] = await Promise.all([
    db.select({
      id: mcpServers.id,
      orgId: mcpServers.orgId,
      workspaceId: mcpServers.workspaceId,
      isCanonical: mcpServers.isCanonical,
      allowWorkspaceMembers: mcpServers.allowWorkspaceMembers,
      name: mcpServers.name,
      description: mcpServers.description,
      mode: mcpServers.mode,
      settings: mcpServers.settings,
      authMode: mcpServers.authMode,
      endUserAccess: mcpServers.endUserAccess,
      bearerTokenHash: mcpServers.bearerTokenHash,
      createdBy: mcpServers.createdBy,
      endUserExternalId: endUsers.externalId,
      createdAt: mcpServers.createdAt,
      updatedAt: mcpServers.updatedAt,
    }).from(mcpServers)
      .leftJoin(endUsers, eq(mcpServers.endUserId, endUsers.id))
      .where(whereClause)
      .orderBy(desc(mcpServers.createdAt), desc(mcpServers.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)::int` })
      .from(mcpServers)
      .where(whereClause),
  ])
  const total = countRows?.[0]?.total ?? servers.length

  return c.json({
    servers: servers.map(s => shapeMcpServerForResponse(s, runtime.config.publicUrl, s.endUserExternalId || null)),
    total,
  })
})

route.get('/api/v1/mcp/servers/:id', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const [server] = await db.select({
    id: mcpServers.id,
    orgId: mcpServers.orgId,
    workspaceId: mcpServers.workspaceId,
    isCanonical: mcpServers.isCanonical,
    allowWorkspaceMembers: mcpServers.allowWorkspaceMembers,
    name: mcpServers.name,
    description: mcpServers.description,
    mode: mcpServers.mode,
    settings: mcpServers.settings,
    authMode: mcpServers.authMode,
    endUserAccess: mcpServers.endUserAccess,
    bearerTokenHash: mcpServers.bearerTokenHash,
    createdBy: mcpServers.createdBy,
    endUserExternalId: endUsers.externalId,
    createdAt: mcpServers.createdAt,
    updatedAt: mcpServers.updatedAt,
  }).from(mcpServers)
    .leftJoin(endUsers, eq(mcpServers.endUserId, endUsers.id))
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .limit(1)

  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const tools = await db.select().from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, id))
    .orderBy(mcpServerTools.sortOrder)

  return c.json({
    server: {
      ...shapeMcpServerForResponse(server, runtime.config.publicUrl, server.endUserExternalId || null),
    },
    tools,
  })
})

route.patch('/api/v1/mcp/servers/:id', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = updateMcpServerSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [existing] = await db.select({
    workspaceId: mcpServers.workspaceId,
    isCanonical: mcpServers.isCanonical,
    allowWorkspaceMembers: mcpServers.allowWorkspaceMembers,
    mode: mcpServers.mode,
    settings: mcpServers.settings,
    authMode: mcpServers.authMode,
    bearerTokenHash: mcpServers.bearerTokenHash,
    endUserId: mcpServers.endUserId,
  }).from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId))).limit(1)
  if (!existing) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')
  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const updates: Record<string, unknown> = { legacySetupAvailable: false }
  if (parsed.data.allowWorkspaceMembers !== undefined) updates.allowWorkspaceMembers = parsed.data.allowWorkspaceMembers
  if (parsed.data.name !== undefined) updates.name = parsed.data.name
  if (parsed.data.description !== undefined) updates.description = parsed.data.description
  const nextMode = parsed.data.mode ?? existing.mode
  if (parsed.data.mode !== undefined) updates.mode = parsed.data.mode
  if (parsed.data.settings !== undefined) updates.settings = mergeMcpServerSettings(existing.settings, parsed.data.settings)
  if (parsed.data.endUserAccess !== undefined) updates.endUserAccess = parsed.data.endUserAccess
  let generatedBearerToken: string | null = null
  let nextEndUserId = existing.endUserId
  if (parsed.data.endUserId !== undefined) {
    if (parsed.data.endUserId === null) {
      nextEndUserId = null
      updates.endUserId = null
    } else {
      if (!existing.workspaceId) {
        return errorResponse(c, 400, 'Cannot set endUserId on MCP server without workspaceId', 'WORKSPACE_REQUIRED')
      }
      const [eu] = await db.select({ id: endUsers.id }).from(endUsers)
        .where(and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, existing.workspaceId), eq(endUsers.externalId, parsed.data.endUserId)))
        .limit(1)
      if (!eu) return errorResponse(c, 404, `End user not found: ${parsed.data.endUserId}`, 'END_USER_NOT_FOUND')
      nextEndUserId = eu.id
      updates.endUserId = eu.id
    }
  }
  const nextAuthMode = (parsed.data.authMode ?? existing.authMode) as McpAuthMode
  if (parsed.data.authMode !== undefined) updates.authMode = nextAuthMode
  const authFieldsChanged = parsed.data.authMode !== undefined || parsed.data.endUserId !== undefined
  if (authFieldsChanged) {
    const currentDenied = await requireSessionEndUserCapability(c, { workspaceId: existing.workspaceId, endUserId: existing.endUserId })
    if (currentDenied) return currentDenied
    if (nextEndUserId !== existing.endUserId) {
      const nextDenied = await requireSessionEndUserCapability(c, { workspaceId: existing.workspaceId, endUserId: nextEndUserId })
      if (nextDenied) return nextDenied
    }
  }
  if (authFieldsChanged && allowsBearer(nextAuthMode)) {
    if (!existing.workspaceId) {
      return errorResponse(c, 400, 'Bearer auth requires a workspace-scoped MCP server', 'WORKSPACE_REQUIRED')
    }
    const compatibility = await getBearerCompatibility(db, existing.workspaceId)
    const staticBearerAllowed = compatibility.compatible || !!nextEndUserId
    if (!staticBearerAllowed) {
      updates.bearerTokenHash = null
    } else if (!existing.bearerTokenHash || (c.get('authContext')?.authMethod === 'session' && nextEndUserId !== existing.endUserId)) {
      generatedBearerToken = generateMcpToken()
      updates.bearerTokenHash = await hashToken(generatedBearerToken)
    }
  } else if (authFieldsChanged) {
    updates.bearerTokenHash = null
  }
  updates.updatedAt = new Date()

  const [result] = await db.update(mcpServers)
    .set(updates)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .returning()

  if (!result) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  if (nextMode === 'CODE') {
    const sandboxClient = createCodeModeSandboxClient(runtime.config)
    if (sandboxClient) {
      const prewarmPromise = replenishCodeModeSandboxPool(sandboxClient, runtime, result, c.get('observability'))
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(prewarmPromise)
      else prewarmPromise.catch(e => console.error('[MCP] CODE sandbox pool prewarm failed:', e))
    }
  }

  // Resolve endUserId UUID back to external ID for response
  let endUserExternalId: string | null = null
  if (result.endUserId) {
    const [eu] = await db.select({ externalId: endUsers.externalId }).from(endUsers)
      .where(eq(endUsers.id, result.endUserId)).limit(1)
    endUserExternalId = eu?.externalId ?? null
  }

  return c.json({
    server: shapeMcpServerForResponse(result, runtime.config.publicUrl, endUserExternalId),
    mcpEndpoint: mcpEndpoint(runtime.config.publicUrl, result.id),
    ...(generatedBearerToken ? { bearerToken: generatedBearerToken } : {}),
  })
})

route.delete('/api/v1/mcp/servers/:id', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const id = requiredUuidParam(c, 'id')

  const [existing] = await db.select({
    workspaceId: mcpServers.workspaceId,
    isCanonical: mcpServers.isCanonical,
    allowWorkspaceMembers: mcpServers.allowWorkspaceMembers,
    endUserId: mcpServers.endUserId,
    settings: mcpServers.settings,
  }).from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId))).limit(1)
  if (!existing) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')
  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  if (existing.isCanonical) return errorResponse(c, 409, 'This endpoint belongs to the MCP Workspace. Delete the workspace explicitly to remove it and its data.', 'MCP_WORKSPACE_ENDPOINT_REQUIRED')

  await db.delete(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))

  const sandboxClient = createCodeModeSandboxClient(config)
  if (sandboxClient) {
    const cleanupPromise = Promise.all([
      sandboxClient.destroySandbox(`weavz-code-${id}`, outboundHeaderRecordWithObservability(undefined, c.get('observability')))
        .then(() => markSandboxDestroyed(db, `weavz-code-${id}`))
        .catch((error) => {
          console.error(`[MCP] Failed to destroy CODE sandbox for server ${id}:`, error)
        }),
      destroyCodeModeSandboxPool(sandboxClient, runtime, id, c.get('observability'), existing),
    ])
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(cleanupPromise)
    else await cleanupPromise
  }

  return c.json({ deleted: true, id })
})

route.post('/api/v1/mcp/servers/:id/regenerate-token', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const [existing] = await db.select({
    workspaceId: mcpServers.workspaceId,
    isCanonical: mcpServers.isCanonical,
    allowWorkspaceMembers: mcpServers.allowWorkspaceMembers,
    authMode: mcpServers.authMode,
    endUserId: mcpServers.endUserId,
  }).from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId))).limit(1)
  if (!existing) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')
  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess
  if (!allowsBearer(existing.authMode)) {
    return errorResponse(c, 409, 'Static bearer auth is not enabled for this MCP server.', 'MCP_BEARER_DISABLED')
  }
  if (!existing.workspaceId) {
    return errorResponse(c, 400, 'Static bearer auth requires a workspace-scoped MCP server', 'WORKSPACE_REQUIRED')
  }
  const capabilityDenied = await requireSessionEndUserCapability(c, { workspaceId: existing.workspaceId, endUserId: existing.endUserId })
  if (capabilityDenied) return capabilityDenied
  const compatibility = await getBearerCompatibility(db, existing.workspaceId)
  if (!compatibility.compatible && !existing.endUserId) {
    return errorResponse(
      c,
      409,
      'Static bearer auth cannot be regenerated for this server while the workspace has strict per-user integrations. Create end-user bearer tokens instead, or attach this server to one end user.',
      'MCP_STATIC_BEARER_INCOMPATIBLE',
      { issues: compatibility.issues },
    )
  }

  const plainToken = generateMcpToken()
  const tokenHash = await hashToken(plainToken)

  const [result] = await db.update(mcpServers)
    .set({ bearerTokenHash: tokenHash, updatedAt: new Date() })
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .returning()

  if (!result) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')
  return c.json({ bearerToken: plainToken, mcpEndpoint: mcpEndpoint(runtime.config.publicUrl, id) })
})

async function createEndUserMcpAccessToken(
  c: AppContext,
  id: string,
  kind: 'access' | 'oauth',
  externalOnly = false,
) {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.json()
  const parsed = (kind === 'oauth' ? createMcpOAuthTokenSchema : createMcpAccessTokenSchema).safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess
  if (!server.workspaceId) {
    return errorResponse(c, 400, 'MCP access tokens require a workspace-scoped MCP server', 'WORKSPACE_REQUIRED')
  }
  if (kind === 'oauth' && !allowsOAuth(server.authMode)) {
    return errorResponse(c, 409, 'MCP OAuth is not enabled for this server.', 'MCP_OAUTH_DISABLED')
  }
  if (kind === 'access' && !allowsBearer(server.authMode)) {
    return errorResponse(c, 409, 'End-user bearer tokens are not enabled for this MCP server.', 'MCP_BEARER_DISABLED')
  }

  const endUserLookup = parsed.data.endUserId
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(endUserLookup)
  const [endUser] = await db.select({
    id: endUsers.id,
    externalId: endUsers.externalId,
  }).from(endUsers)
    .where(and(
      eq(endUsers.orgId, orgId),
      eq(endUsers.workspaceId, server.workspaceId),
      isUuid && !externalOnly ? or(eq(endUsers.id, endUserLookup), eq(endUsers.externalId, endUserLookup)) : eq(endUsers.externalId, endUserLookup),
    ))
    .limit(1)
  if (!endUser) return errorResponse(c, 404, `End user not found: ${endUserLookup}`, 'END_USER_NOT_FOUND')
  const capabilityDenied = await requireSessionEndUserCapability(c, { workspaceId: server.workspaceId, endUserId: endUser.id })
  if (capabilityDenied) return capabilityDenied

  const authMethod: 'bearer' | 'oauth' = kind === 'access' ? 'bearer' : 'oauth'
  const accessToken = authMethod === 'bearer' ? generateMcpToken() : generateMcpOAuthAccessToken()
  const tokenHash = await hashToken(accessToken)
  const expiresIn = parsed.data.expiresIn ?? 60 * 60 * 24 * 30
  const expiresAt = new Date(Date.now() + expiresIn * 1000)
  const scopes = validateMcpScopes(parsed.data.scopes, server.mode)
  if (!scopes) {
    return errorResponse(c, 400, server.mode === 'CODE'
      ? 'Invalid MCP scopes. CODE servers support mcp:tools and mcp:code.'
      : 'Invalid MCP scopes. TOOLS servers support mcp:tools.',
      'INVALID_MCP_SCOPES')
  }

  await claimWorkspaceMcpEndpoint(db, server)
  const [token] = await db.insert(mcpOAuthTokens).values({
    orgId,
    mcpServerId: server.id,
    workspaceId: server.workspaceId,
    endUserId: endUser.id,
    tokenHash,
    tokenPrefix: accessToken.slice(0, 12),
    scopes,
    issuedBy: c.get('userId') || c.get('authContext')?.authMethod || 'api',
    expiresAt,
  }).returning({
    id: mcpOAuthTokens.id,
    tokenPrefix: mcpOAuthTokens.tokenPrefix,
    expiresAt: mcpOAuthTokens.expiresAt,
    createdAt: mcpOAuthTokens.createdAt,
  })

  return c.json({
    accessToken,
    ...(kind === 'access' ? { bearerToken: accessToken } : {}),
    token: {
      ...token,
      scopes,
      endUserId: endUser.externalId || endUser.id,
      authMethod,
      tokenType: authMethod === 'bearer' ? 'mcp_bearer' : 'mcp_oauth',
    },
    mcpEndpoint: mcpEndpoint(runtime.config.publicUrl, server.id),
  }, 201)
}

// One MCP Workspace identifier is enough for the normal delegated access flow.
route.post('/api/v1/workspaces/:id/access-tokens', requireOrg, async (c: AppContext) => {
  const workspaceId = requiredUuidParam(c, 'id')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const scope = checkWorkspaceAccess(c.get('authContext'), workspaceId)
  if (!scope.allowed) return errorResponse(c, 403, scope.error, 'SCOPE_DENIED')
  const [target] = await runtime.db.select({ workspace: workspaces, server: mcpServers }).from(workspaces)
    .leftJoin(mcpServers, and(eq(mcpServers.workspaceId, workspaces.id), eq(mcpServers.orgId, orgId), eq(mcpServers.isCanonical, true)))
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, orgId))).limit(1)
  if (!target) return errorResponse(c, 404, 'MCP Workspace not found', 'WORKSPACE_NOT_FOUND')
  if (target.workspace.suspended || target.workspace.suspendedAt) return errorResponse(c, 403, 'This MCP Workspace is suspended.', 'WORKSPACE_SUSPENDED')
  const server = target.server || await runtime.db.transaction(tx => ensureWorkspaceMcpServer(tx, { orgId, workspaceId }))
  if (server.suspended || server.suspendedAt) return errorResponse(c, 403, 'This MCP Workspace endpoint is suspended.', 'MCP_SUSPENDED')
  // Both are end-user-scoped tokens. Match the endpoint's existing auth mode;
  // never enable shared static bearer or change authentication implicitly.
  return createEndUserMcpAccessToken(c, server.id, allowsOAuth(server.authMode) ? 'oauth' : 'access', true)
})

route.post('/api/v1/mcp/servers/:id/access-tokens', requireOrg, async (c: AppContext) => {
  return createEndUserMcpAccessToken(c, requiredUuidParam(c, 'id'), 'access')
})

route.post('/api/v1/mcp/servers/:id/oauth-tokens', requireOrg, async (c: AppContext) => {
  return createEndUserMcpAccessToken(c, requiredUuidParam(c, 'id'), 'oauth')
})

// -- MCP Server Tools CRUD ---------------------------------------------------

route.post('/api/v1/mcp/servers/:id/tools', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const serverId = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = addToolSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, serverId), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const { integrationName, actionName, toolType, connectionId, displayName, description, inputDefaults, partialIds: toolPartialIds, sortOrder } = parsed.data
  const integrationAlias = parsed.data.integrationAlias || integrationName

  // Validate: all tools sharing an alias on one server must have the same integrationName
  const [conflicting] = await db.select({ integrationName: mcpServerTools.integrationName }).from(mcpServerTools)
    .where(and(
      eq(mcpServerTools.mcpServerId, serverId),
      eq(mcpServerTools.integrationAlias, integrationAlias),
    ))
    .limit(1)
  if (conflicting && conflicting.integrationName !== integrationName) {
    return errorResponse(c, 409, `Alias "${integrationAlias}" is already used for integration "${conflicting.integrationName}"`, 'ALIAS_CONFLICT')
  }

  const partialValidation = await validateToolPartialIds(c, db, orgId, server.workspaceId, toolPartialIds, integrationName, actionName, integrationAlias)
  if (partialValidation) return partialValidation

  if (connectionId) {
    const [conn] = await db.select({
      id: connections.id,
      integrationName: connections.integrationName,
      workspaceId: connections.workspaceId,
      endUserId: connections.endUserId,
    }).from(connections)
      .where(and(eq(connections.id, connectionId), eq(connections.orgId, orgId)))
      .limit(1)

    if (!conn) return errorResponse(c, 400, 'Connection not found in this org', 'INVALID_CONNECTION')
    if (conn.integrationName !== integrationName) {
      return errorResponse(c, 400, `Connection is for '${conn.integrationName}', not '${integrationName}'`, 'CONNECTION_MISMATCH')
    }
    if (server.workspaceId && conn.workspaceId && conn.workspaceId !== server.workspaceId) {
      return errorResponse(c, 400, 'Connection belongs to a different workspace', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (!server.workspaceId && conn.workspaceId) {
      return errorResponse(c, 400, 'Workspace-scoped connection cannot be attached to an org-level MCP server', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (!server.endUserId && conn.endUserId) {
      return errorResponse(c, 400, 'End-user scoped connection cannot be attached to a shared MCP server', 'CONNECTION_SCOPE_MISMATCH')
    }
    if (server.endUserId && conn.endUserId && conn.endUserId !== server.endUserId) {
      return errorResponse(c, 400, 'Connection belongs to a different end user', 'CONNECTION_SCOPE_MISMATCH')
    }
  }

  await claimWorkspaceMcpEndpoint(db, server)
  try {
    const [tool] = await db.insert(mcpServerTools).values({
      mcpServerId: serverId,
      integrationName, integrationAlias, actionName,
      toolType: toolType || 'ACTION',
      connectionId, displayName, description, inputDefaults,
      partialIds: toolPartialIds?.length ? toolPartialIds : null,
      sortOrder: sortOrder || 0,
    }).returning()

    return c.json({ tool }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Tool already exists for this alias+action', 'DUPLICATE')
    throw error
  }
})

route.patch('/api/v1/mcp/servers/:id/tools/:toolId', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const serverId = requiredUuidParam(c, 'id')
  const toolId = requiredUuidParam(c, 'toolId')
  const body = await c.req.json()

  const [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, serverId), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess

    const [currentTool] = await db.select({
      integrationName: mcpServerTools.integrationName,
      integrationAlias: mcpServerTools.integrationAlias,
      actionName: mcpServerTools.actionName,
      partialIds: mcpServerTools.partialIds,
    }).from(mcpServerTools)
    .where(and(eq(mcpServerTools.id, toolId), eq(mcpServerTools.mcpServerId, serverId)))
    .limit(1)
  if (!currentTool) return errorResponse(c, 404, 'Tool not found', 'NOT_FOUND')

  const updates: Record<string, unknown> = {}
  if (body.displayName !== undefined) updates.displayName = body.displayName
  if (body.description !== undefined) updates.description = body.description
  if (body.inputDefaults !== undefined) updates.inputDefaults = body.inputDefaults
    if (body.partialIds !== undefined || body.integrationAlias !== undefined) {
      const targetPartialIds = body.partialIds !== undefined ? body.partialIds : currentTool.partialIds
      const targetIntegrationAlias = typeof body.integrationAlias === 'string' ? body.integrationAlias : currentTool.integrationAlias
      const partialValidation = await validateToolPartialIds(c, db, orgId, server.workspaceId, targetPartialIds, currentTool.integrationName, currentTool.actionName, targetIntegrationAlias)
      if (partialValidation) return partialValidation
      if (body.partialIds !== undefined) {
        updates.partialIds = Array.isArray(body.partialIds) && body.partialIds.length > 0 ? body.partialIds : null
      }
    }
  if (body.sortOrder !== undefined) updates.sortOrder = body.sortOrder
  if (body.connectionId !== undefined) {
    if (body.connectionId === null) {
      updates.connectionId = null
    } else if (typeof body.connectionId === 'string') {
      const [conn] = await db.select({
        integrationName: connections.integrationName,
        workspaceId: connections.workspaceId,
        endUserId: connections.endUserId,
      }).from(connections)
        .where(and(eq(connections.id, body.connectionId), eq(connections.orgId, orgId)))
        .limit(1)

      if (!conn) return errorResponse(c, 400, 'Connection not found in this org', 'INVALID_CONNECTION')
      if (conn.integrationName !== currentTool.integrationName) {
        return errorResponse(c, 400, `Connection is for '${conn.integrationName}', not '${currentTool.integrationName}'`, 'CONNECTION_MISMATCH')
      }
      if (server.workspaceId && conn.workspaceId && conn.workspaceId !== server.workspaceId) {
        return errorResponse(c, 400, 'Connection belongs to a different workspace', 'CONNECTION_SCOPE_MISMATCH')
      }
      if (!server.workspaceId && conn.workspaceId) {
        return errorResponse(c, 400, 'Workspace-scoped connection cannot be attached to an org-level MCP server', 'CONNECTION_SCOPE_MISMATCH')
      }
      if (!server.endUserId && conn.endUserId) {
        return errorResponse(c, 400, 'End-user scoped connection cannot be attached to a shared MCP server', 'CONNECTION_SCOPE_MISMATCH')
      }
      if (server.endUserId && conn.endUserId && conn.endUserId !== server.endUserId) {
        return errorResponse(c, 400, 'Connection belongs to a different end user', 'CONNECTION_SCOPE_MISMATCH')
      }

      updates.connectionId = body.connectionId
    } else {
      return errorResponse(c, 400, 'connectionId must be a UUID string or null', 'VALIDATION_ERROR')
    }
  }

  if (body.integrationAlias !== undefined) {
    if (typeof body.integrationAlias !== 'string' || !INTEGRATION_ALIAS_REGEX.test(body.integrationAlias) || body.integrationAlias.length > 64) {
      return errorResponse(c, 400, 'Invalid integrationAlias', 'VALIDATION_ERROR')
    }

    const [conflicting] = await db.select({ integrationName: mcpServerTools.integrationName })
      .from(mcpServerTools)
      .where(and(
        eq(mcpServerTools.mcpServerId, serverId),
        eq(mcpServerTools.integrationAlias, body.integrationAlias),
      ))
      .limit(1)
    if (conflicting && conflicting.integrationName !== currentTool.integrationName) {
      return errorResponse(c, 409, `Alias "${body.integrationAlias}" is already used for integration "${conflicting.integrationName}"`, 'ALIAS_CONFLICT')
    }

    updates.integrationAlias = body.integrationAlias
  }

  await claimWorkspaceMcpEndpoint(db, server)
  const [result] = await db.update(mcpServerTools)
    .set(updates)
    .where(and(eq(mcpServerTools.id, toolId), eq(mcpServerTools.mcpServerId, serverId)))
    .returning()

  if (!result) return errorResponse(c, 404, 'Tool not found', 'NOT_FOUND')
  return c.json({ tool: result })
})

route.delete('/api/v1/mcp/servers/:id/tools/:toolId', requireOrg, requireMcpManagement, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const serverId = requiredUuidParam(c, 'id')
  const toolId = requiredUuidParam(c, 'toolId')

  const [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, serverId), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess

  await claimWorkspaceMcpEndpoint(db, server)
  const result = await db.delete(mcpServerTools)
    .where(and(eq(mcpServerTools.id, toolId), eq(mcpServerTools.mcpServerId, serverId)))
    .returning({ id: mcpServerTools.id })

  if (result.length === 0) return errorResponse(c, 404, 'Tool not found', 'NOT_FOUND')
  return c.json({ deleted: true, id: toolId })
})

// ============================================================================
// MCP CODE-MODE ENDPOINTS
// ============================================================================

// Execute code against a server's configured tools (for dashboard/API testing)
route.post('/api/v1/mcp/servers/:id/execute-code', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const id = requiredUuidParam(c, 'id')
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  let [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess
  if (server.suspendedAt) {
    return errorResponse(c, 403, 'This MCP server has been suspended. Upgrade your plan to restore access.', 'MCP_SUSPENDED')
  }
  const executionIdentity = await resolveSessionExecutionEndUser(c, { workspaceId: server.workspaceId, endUserId: server.endUserId })
  if (!executionIdentity.allowed) return executionIdentity.response
  await claimWorkspaceMcpEndpoint(db, server)
  server = { ...server, endUserId: executionIdentity.endUserId }

  const body = await c.req.json()
  const code = typeof body.code === 'string' ? body.code : undefined
  const approvalId = typeof body.approvalId === 'string' ? body.approvalId : undefined
  const hasCode = !!code?.trim()
  const hasApprovalId = !!approvalId?.trim()
  if (hasCode === hasApprovalId) {
    return errorResponse(c, 400, 'Pass exactly one of code or approvalId', 'INVALID_CODE_EXECUTE_REQUEST')
  }
  const waitOverride = hasApprovalId
    ? parseCodeModeApprovalWaitOverride(body.waitForApprovalSeconds)
    : { ok: true as const }
  if (!waitOverride.ok) {
    return errorResponse(c, 400, waitOverride.error, 'INVALID_CODE_EXECUTE_REQUEST')
  }
  const toolArgs = hasApprovalId
    ? { approvalId, waitForApprovalSeconds: waitOverride.value }
    : { code }

  // Sandbox quota check (skip for playground if not counting)
  const isPlayground = c.req.header('x-source') === 'playground'
  const countPlayground = !!config.billingCountPlayground
  let sandboxTimeoutMs: number | undefined
  let sandboxQuota: Awaited<ReturnType<typeof checkSandboxQuota>> | undefined
  const billingEnabled = isBillingEnforced(config)
  if (billingEnabled && (!isPlayground || countPlayground)) {
    sandboxQuota = await checkSandboxQuota(db, cache, orgId, { billingEnabled })
    if (!sandboxQuota.allowed) {
      enqueueBillingLimitWarning(runtime, {
        orgId,
        metric: 'sandboxSeconds',
        metricLabel: 'Sandbox time',
        current: sandboxQuota.secondsUsed,
        limit: sandboxQuota.secondsLimit,
        planName: sandboxQuota.plan,
      })
      return errorResponse(c, 403, `Monthly sandbox time limit reached (${sandboxQuota.secondsUsed}s/${sandboxQuota.secondsLimit}s on ${sandboxQuota.plan} plan)`, 'QUOTA_EXCEEDED', {
        metric: 'sandboxSeconds', current: sandboxQuota.secondsUsed, limit: sandboxQuota.secondsLimit, plan: sandboxQuota.plan,
      })
    }
    if (Number.isFinite(sandboxQuota.maxDuration)) {
      sandboxTimeoutMs = sandboxQuota.maxDuration * 1000
    }
  }

  const startTime = Date.now()
  const { handleCodeModeToolCall } = await import('../lib/mcp/code-mode')
  let result
  let sandboxRan = false
  let sandboxDurationMs: number | undefined
  const mcpAuthMethod = requestSource === 'dashboard' || requestSource === 'playground' ? 'dashboard' : 'api'
  try {
    result = await handleCodeModeToolCall(db, runtime, server, 'weavz_execute', toolArgs, sandboxTimeoutMs, c.get('observability'), {
      source: requestSource,
      mcpAuthMethod,
    })
    const codeExecutionStatus = (result as { __weavzExecutionStatus?: string }).__weavzExecutionStatus
    sandboxRan = (result as { __weavzSandboxRan?: boolean }).__weavzSandboxRan === true
    sandboxDurationMs = (result as { __weavzSandboxDurationMs?: number }).__weavzSandboxDurationMs
    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.mcp.code_execute',
      startedAt: startTime,
      attributes: {
        'org.id': orgId,
        'workspace.id': server.workspaceId,
        'end_user.id': server.endUserId,
        'mcp.server_id': server.id,
        'mcp.mode': 'CODE',
        'mcp.tool': 'weavz_execute',
        source: requestSource,
        ...(code ? { 'code.length': code.length } : {}),
        ...(approvalId ? { 'approval.id': approvalId } : {}),
        ...(codeExecutionStatus ? { 'code.execution_status': codeExecutionStatus } : {}),
        'code.sandbox_ran': sandboxRan,
        ...(typeof sandboxDurationMs === 'number' ? { 'sandbox.duration_ms': sandboxDurationMs } : {}),
      },
      error: result.isError ? new Error('MCP execute-code returned an error') : undefined,
      alwaysExport: true,
    })
  } catch (error) {
    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.mcp.code_execute',
      startedAt: startTime,
      attributes: {
        'org.id': orgId,
        'workspace.id': server.workspaceId,
        'end_user.id': server.endUserId,
        'mcp.server_id': server.id,
        'mcp.mode': 'CODE',
        'mcp.tool': 'weavz_execute',
        source: requestSource,
        ...(code ? { 'code.length': code.length } : {}),
        ...(approvalId ? { 'approval.id': approvalId } : {}),
      },
      error,
      alwaysExport: true,
    })
    if (error instanceof SandboxQuotaExceededError) return errorResponse(c, 403, error.message, 'QUOTA_EXCEEDED', { metric: 'sandboxSeconds', current: error.current, limit: error.limit, plan: error.plan })
    throw error
  }
  const durationMs = typeof sandboxDurationMs === 'number' && Number.isFinite(sandboxDurationMs)
    ? sandboxDurationMs
    : Date.now() - startTime
  const durationSeconds = Math.ceil(Math.max(0, durationMs) / 1000)
  const actionsExecuted = (result as { __weavzActionsExecuted?: ActionTrace[] }).__weavzActionsExecuted
  const actionsMetadata = codeActionMetadata(actionsExecuted)

  const logPromise = logActivity(db, {
    orgId,
    type: 'mcp.code_executed',
    resourceId: server.id,
    status: result.isError ? 'error' : 'success',
    userId: c.get('userId'),
    workspaceId: server.workspaceId || undefined,
    metadata: {
      serverId: server.id,
      source: requestSource,
      ...(code ? { codeLength: code.length } : {}),
      ...(approvalId ? { approvalId } : {}),
      executionStatus: (result as { __weavzExecutionStatus?: string }).__weavzExecutionStatus,
      sandboxRan,
      ...(typeof sandboxDurationMs === 'number' ? { sandboxDurationMs } : {}),
      actionCount: actionsExecuted?.length || 0,
      ...(actionsMetadata ? { actionsExecuted: actionsMetadata } : {}),
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  // The outer Code Mode call meters code execution and sandbox time only.
  // Internal weavz.* action calls are metered at their execution boundary.
  if (sandboxRan && (!isPlayground || countPlayground)) {
    const usagePromises: Promise<void>[] = []
    usagePromises.push(incrementUsage(db, orgId, 'codeExecutions').catch((err) => {
      console.error('[Usage] Failed to increment execute-code code executions:', err)
    }))
    if (durationSeconds > 0) {
      // Sandbox seconds are prepaid/settled once at the actual code boundary.
      if (sandboxQuota) {
        enqueueBillingLimitWarning(runtime, {
          orgId,
          metric: 'sandboxSeconds',
          metricLabel: 'Sandbox time',
          current: sandboxQuota.secondsUsed + durationSeconds,
          limit: sandboxQuota.secondsLimit,
          planName: sandboxQuota.plan,
        })
      }
    }

    if (runtime.executionCtx?.waitUntil) {
      runtime.executionCtx.waitUntil(Promise.all(usagePromises))
    }
  }

  return c.json(result)
})

// Fetch generated TypeScript declarations for an alias (for dashboard display)
route.get('/api/v1/mcp/servers/:id/declarations/:alias', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const alias = requiredParam(c, 'alias')

  const [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const serverToolsList = await db.select().from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, id))

  const aliasMatch = serverToolsList.find((t) => t.integrationAlias === alias)
  if (!aliasMatch) return errorResponse(c, 404, `Alias not found on this MCP server: ${alias}`, 'ALIAS_NOT_FOUND')

  const integrationName = aliasMatch.integrationName
  const metadata = await getIntegrationMetadata(integrationName)
  if (!metadata) return errorResponse(c, 404, `App metadata not found for alias ${alias} (${integrationName})`, 'INTEGRATION_NOT_FOUND')

  const { generateIntegrationDeclarations } = await import('../lib/mcp/codegen')
  const { resolveHiddenInputKeysForTools } = await import('../lib/mcp/input-visibility')
  const hiddenInputs = await resolveHiddenInputKeysForTools(db, server, serverToolsList)
  const declarations = generateIntegrationDeclarations(alias, metadata, serverToolsList, hiddenInputs)

  return c.json({ declarations })
})

// Proxy MCP JSON-RPC for dashboard testing (uses org auth instead of MCP bearer token)
route.post('/api/v1/mcp/servers/:id/protocol', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  let [server] = await db.select().from(mcpServers)
    .where(and(eq(mcpServers.id, id), eq(mcpServers.orgId, orgId)))
    .limit(1)
  if (!server) return errorResponse(c, 404, 'MCP server not found', 'NOT_FOUND')

  const workspaceAccess = await requireMcpWorkspaceAccess(c, db, orgId, server.workspaceId)
  if (workspaceAccess) return workspaceAccess
  if (server.suspendedAt) {
    return errorResponse(c, 403, 'This MCP server has been suspended. Upgrade your plan to restore access.', 'MCP_SUSPENDED')
  }
  const executionIdentity = await resolveSessionExecutionEndUser(c, { workspaceId: server.workspaceId, endUserId: server.endUserId })
  if (!executionIdentity.allowed) return executionIdentity.response
  await claimWorkspaceMcpEndpoint(db, server)
  server = { ...server, endUserId: executionIdentity.endUserId }

  const body = await c.req.json()
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })
  const response = await handleMcpRequest(db, runtime, server, body, {
    source: requestSource,
    observability: c.get('observability'),
    logger: c.get('logger'),
    mcpAuthMethod: 'dashboard',
  })

  if (response === null) return c.body(null, 204)
  return c.json(response)
})

export default route
