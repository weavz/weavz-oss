import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, desc, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm'
import {
  activityLog,
  connections,
  endUsers,
  members,
  organizations,
  sessions,
  workspaceIntegrations,
  type Database,
} from '@weavz/core/db'
import { getIntegrationMetadata, getIntegrationRetirement } from '@weavz/core/integrations'
import {
  isPersistenceSettingsIntegration,
  normalizeWorkspaceIntegrationSettings,
} from '@weavz/core/workspace-integration-settings'
import {
  requireOrg,
  errorResponse,
  zodErrorDetails,
  type AppBindings,
  type AppContext,
} from './_helpers'
import {
  findAuthenticatedWorkspaceEndUser,
  ensureAuthenticatedWorkspaceEndUser,
} from '../lib/end-users/authenticated'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { requireSessionSameOrigin } from '../lib/connections/session-authority'
import { syncWorkspaceIntegrationToServers } from '../lib/workspace-sync'
import { createHostedConnectToken } from './connect'
import { revokeDeletedWakaTimeConnections, workspaceIntegrationUserConnectionExternalId } from '@weavz/core/connections'
import { getBearerEnabledServersForWorkspace } from '../lib/mcp/auth-mode'

import { ProjectContextError, setupProjectContext } from '../lib/workspaces/project-context'
import { personalAppAuthState } from '../lib/personal-app-auth'

const route = new Hono<AppBindings>()
const manager = (c: AppContext) =>
  c
    .get('authContext')
    ?.role?.split(',')
    .some((role) => ['owner', 'admin'].includes(role.trim())) ?? false
const querySchema = z.object({
  workspaceId: z.string().uuid(),
  tab: z.enum(['all', 'connected', 'shared']).default('all'),
  search: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
})
const connectSchema = z
  .object({
    workspaceId: z.string().uuid(),
    workspaceIntegrationId: z.string().uuid().optional(),
    integrationName: z.string().min(1).optional(),
    connectionStrategy: z.enum(['per_user', 'fixed']).default('per_user'),
    authMethodKey: z.string().min(1).optional(),
  })
  .strict()
  .refine((v) => v.workspaceIntegrationId || v.integrationName, 'Choose an app')
const disconnectSchema = z
  .object({
    workspaceId: z.string().uuid(),
    workspaceIntegrationId: z.string().uuid(),
    connectionId: z.string().uuid(),
  })
  .strict()

async function personalScope(c: AppContext, workspaceId: string): Promise<Response | null> {
  if (c.get('authContext')?.authMethod !== 'session' || !c.get('userId'))
    return errorResponse(c, 403, 'Sign in to manage your apps', 'SESSION_REQUIRED')
  const access = await verifyOrgWorkspaceAccess(
    c.get('runtime').db,
    c.get('authContext'),
    c.get('orgId'),
    workspaceId,
  )
  return access.allowed ? null : errorResponse(c, access.status, access.error, access.code)
}

// This session-only facade intentionally has no customer OpenAPI/SDK surface.
// Only return a success recorded for the authenticated workspace identity.
// Historical events without an end-user principal are deliberately excluded.
route.get('/api/v1/personal/first-success', requireOrg, async (c) => {
  const parsed = z.object({ workspaceId: z.string().uuid() }).safeParse(c.req.query())
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const { workspaceId } = parsed.data
  const denied = await personalScope(c, workspaceId)
  if (denied) return denied
  const { db } = c.get('runtime')
  const identity = await findAuthenticatedWorkspaceEndUser(db, {
    orgId: c.get('orgId'), workspaceId, authUserId: c.get('userId')!,
  })
  if (!identity) return c.json({ verified: false })
  const [event] = await db.select({ id: activityLog.id }).from(activityLog).where(and(
    eq(activityLog.orgId, c.get('orgId')),
    eq(activityLog.workspaceId, workspaceId),
    eq(activityLog.status, 'success'),
    sql`${activityLog.metadata}->>'endUserId' = ${identity.id}`,
    sql`${activityLog.metadata}->>'mcpAuthMethod' in ('oauth', 'bearer')`,
    or(
      and(eq(activityLog.type, 'mcp.tool_called'), isNotNull(activityLog.integrationName), isNotNull(activityLog.actionName)),
      and(eq(activityLog.type, 'mcp.code_executed'), sql`${activityLog.metadata}->'actionsExecuted' @> '[{"status":"success"}]'::jsonb`),
    ),
  )).orderBy(desc(activityLog.createdAt)).limit(1)
  return c.json(event ? { verified: true, eventId: event.id } : { verified: false })
})

route.get('/api/v1/personal/apps', requireOrg, async (c) => {
  const parsed = querySchema.safeParse(c.req.query())
  if (!parsed.success)
    return errorResponse(
      c,
      400,
      'Invalid request',
      'VALIDATION_ERROR',
      zodErrorDetails(parsed.error),
    )
  const { workspaceId, tab, search, limit, offset } = parsed.data
  const denied = await personalScope(c, workspaceId)
  if (denied) return denied
  const { db } = c.get('runtime')
  const identity = await findAuthenticatedWorkspaceEndUser(db, {
    orgId: c.get('orgId'),
    workspaceId,
    authUserId: c.get('userId')!,
  })
  const aliases = await db
    .select()
    .from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, workspaceId))
    .orderBy(asc(workspaceIntegrations.sortOrder), asc(workspaceIntegrations.alias))
  // Select metadata only: credential values never enter this facade's process.
  const credentials = await db
    .select({
      id: connections.id,
      externalId: connections.externalId,
      displayName: connections.displayName,
      status: connections.status,
      integrationName: connections.integrationName,
      authMethodKey: connections.authMethodKey,
      scope: connections.scope,
      endUserId: connections.endUserId,
    })
    .from(connections)
    .where(
      and(
        eq(connections.orgId, c.get('orgId')),
        eq(connections.workspaceId, workspaceId),
        isNull(connections.suspendedAt),
        or(
          and(eq(connections.scope, 'WORKSPACE'), isNull(connections.endUserId)),
          identity
            ? and(eq(connections.scope, 'USER'), eq(connections.endUserId, identity.id))
            : sql`false`,
        ),
      ),
    )
  const all = await Promise.all(
    aliases.map(async (alias) => {
      const meta = await getIntegrationMetadata(alias.integrationName)
      const authState = personalAppAuthState(meta, alias.authMethodKey)
      const shared = alias.connectionStrategy === 'fixed'
      const requiresConnection = authState.requiresConnection
      const userCandidates = credentials.filter(row => identity && row.endUserId === identity.id && row.scope === 'USER' && row.integrationName === alias.integrationName && (!alias.authMethodKey || row.authMethodKey === alias.authMethodKey))
      const canonicalCandidates = identity ? userCandidates.filter(row => row.externalId === workspaceIntegrationUserConnectionExternalId({ endUserId: identity.id, workspaceIntegrationId: alias.id })) : []
      const canonical = canonicalCandidates.length === 1 ? canonicalCandidates[0] : undefined
      const legacy = identity && userCandidates.find(row => row.externalId === `${identity.id}_${alias.id}`)
      const oneAlias = aliases.filter(item => item.integrationName === alias.integrationName).length === 1
      // The execution resolver prefers a canonical alias credential, then requires
      // an unambiguous user credential. Never present an arbitrary fallback as ready.
      const connectionAmbiguous = requiresConnection && !shared && (canonicalCandidates.length > 1 || (!canonical && (userCandidates.length > 1 || (userCandidates.length === 1 && !legacy && !oneAlias))))
      const connection = !authState.known ? undefined : shared
        ? credentials.find(
            (row) =>
              row.id === alias.connectionId &&
              row.scope === 'WORKSPACE' &&
              !row.endUserId &&
              row.integrationName === alias.integrationName &&
              (!alias.authMethodKey || row.authMethodKey === alias.authMethodKey),
          )
        : canonical || (!connectionAmbiguous ? legacy || (oneAlias ? userCandidates[0] : undefined) : undefined)
      return {
        workspaceIntegrationId: alias.id,
        alias: alias.alias,
        integrationName: alias.integrationName,
        displayName: alias.displayName || meta?.displayName || alias.alias,
        logoUrl: meta?.logoUrl || null,
        connectionStrategy: alias.connectionStrategy,
        advanced:
          alias.connectionStrategy === 'per_user_with_fallback' ||
          Boolean(authState.known && alias.connectionId && !connection),
        available: authState.known,
        requiresConnection,
        connection: connection
          ? { id: connection.id, displayName: connection.displayName, status: connection.status }
          : null,
        connectionAmbiguous,
        connected: authState.known && (!requiresConnection || connection?.status === 'ACTIVE'),
        shared,
      }
    }),
  )
  const filtered = all.filter(
    (app) =>
      (tab !== 'shared' || app.shared) &&
      (tab !== 'connected' || app.connected) &&
      (!search ||
        `${app.displayName} ${app.alias} ${app.integrationName}`
          .toLowerCase()
          .includes(search.toLowerCase())),
  )
  return c.json({
    apps: filtered.slice(offset, offset + limit),
    total: filtered.length,
    hasMore: offset + limit < filtered.length,
    canManageTeam: manager(c),
  })
})

route.post('/api/v1/personal/apps/connect', requireOrg, async (c) => {
  const csrf = requireSessionSameOrigin(c)
  if (csrf) return csrf
  const parsed = connectSchema.safeParse(await c.req.json())
  if (!parsed.success)
    return errorResponse(
      c,
      400,
      'Invalid request',
      'VALIDATION_ERROR',
      zodErrorDetails(parsed.error),
    )
  const data = parsed.data
  const denied = await personalScope(c, data.workspaceId)
  if (denied) return denied
  const runtime = c.get('runtime'),
    { db } = runtime
  if (data.connectionStrategy === 'fixed' && !manager(c))
    return errorResponse(
      c,
      403,
      'An organization owner or admin must connect an app for the team.',
      'ORG_MANAGER_REQUIRED',
    )
  let [alias] = data.workspaceIntegrationId
    ? await db
        .select()
        .from(workspaceIntegrations)
        .where(
          and(
            eq(workspaceIntegrations.id, data.workspaceIntegrationId),
            eq(workspaceIntegrations.workspaceId, data.workspaceId),
          ),
        )
        .limit(1)
    : []
  if (data.workspaceIntegrationId && !alias)
    return errorResponse(c, 404, 'App not found in this workspace', 'NOT_FOUND')
  if (
    alias &&
    ((data.integrationName && data.integrationName !== alias.integrationName) ||
      (data.authMethodKey && alias.authMethodKey && data.authMethodKey !== alias.authMethodKey))
  )
    return errorResponse(
      c,
      400,
      'This app uses a different sign-in configuration. Refresh your apps before connecting.',
      'APP_CONFIGURATION_CHANGED',
    )
  const integrationName = alias?.integrationName || data.integrationName!
  const metadata = await getIntegrationMetadata(integrationName)
  if (!metadata) return errorResponse(c, 404, 'App not found', 'INTEGRATION_NOT_FOUND')
  const options = (metadata.authOptions || []).filter((option) => option.type !== 'NONE')
  const authMethodKey = data.authMethodKey || alias?.authMethodKey || options[0]?.key
  if (authMethodKey && !options.some((option) => option.key === authMethodKey))
    return errorResponse(c, 400, 'Choose an available sign-in method', 'INVALID_AUTH_METHOD')
  if (options.length > 1 && !data.authMethodKey && !alias?.authMethodKey)
    return errorResponse(c, 400, 'Choose a sign-in method', 'AUTH_METHOD_REQUIRED', {
      methods: options.map((o) => ({ key: o.key, type: o.type })),
    })
  if (alias?.connectionStrategy === 'per_user_with_fallback')
    return errorResponse(
      c,
      409,
      'This app uses advanced account routing. Manage it in Developer platform.',
      'ADVANCED_APP_CONFIGURATION',
    )
  if (!alias || alias.connectionStrategy !== data.connectionStrategy) {
    if (!manager(c))
      return errorResponse(
        c,
        403,
        'Ask an organization owner or admin to add this app. You can connect your own accounts to apps already enabled for you.',
        'ORG_MANAGER_REQUIRED',
      )
    const retired = getIntegrationRetirement(integrationName)
    if (retired) return errorResponse(c, 400, retired.reason, 'INTEGRATION_RETIRED')
    if (
      options.length &&
      data.connectionStrategy === 'per_user' &&
      (await getBearerEnabledServersForWorkspace(db, data.workspaceId)).length
    ) {
      return errorResponse(
        c,
        409,
        'This workspace has an agent connection that requires shared accounts. Choose another workspace or review its access in Developer platform.',
        'MCP_BEARER_INCOMPATIBLE',
      )
    }
    const previous = alias
    alias = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-alias:${data.workspaceId}`}, 0))`,
      )
      const current = await tx
        .select()
        .from(workspaceIntegrations)
        .where(eq(workspaceIntegrations.workspaceId, data.workspaceId))
      const reusable =
        !data.workspaceIntegrationId &&
        current.find(
          (row) =>
            row.integrationName === integrationName &&
            row.connectionStrategy === data.connectionStrategy &&
            (!authMethodKey || row.authMethodKey === authMethodKey),
        )
      if (reusable) return reusable
      const base =
        `${integrationName.replace(/[^a-z0-9_-]/g, '_').replace(/^[^a-z]/, 'app_')}${data.connectionStrategy === 'fixed' ? '_team' : ''}`.slice(
          0,
          55,
        )
      let name = base,
        index = 2
      while (current.some((row) => row.alias === name)) name = `${base}_${index++}`
      const settings = {
        ...normalizeWorkspaceIntegrationSettings(integrationName, undefined),
        ...((previous?.settings as Record<string, unknown>) || {}),
        ...(isPersistenceSettingsIntegration(integrationName)
          ? {
              persistence: {
                scope: data.connectionStrategy === 'fixed' ? 'workspace' : 'end_user',
              },
            }
          : {}),
      }
      const [created] = await tx
        .insert(workspaceIntegrations)
        .values({
          workspaceId: data.workspaceId,
          integrationName,
          alias: name,
          connectionStrategy: data.connectionStrategy,
          authMethodKey,
          oauthAppMode:
            previous?.oauthAppMode ||
            (options.some((o) => o.key === authMethodKey && o.type.includes('OAUTH2'))
              ? 'weavz_managed'
              : null),
          oauthAppId: previous?.oauthAppId,
          enabledActions: previous?.enabledActions ?? null,
          settings,
          displayName: previous?.displayName || metadata.displayName,
        })
        .returning()
      await syncWorkspaceIntegrationToServers(tx as Database, created)
      return created
    })
  }
  if (!options.length)
    return c.json({ ready: true, app: { workspaceIntegrationId: alias.id, alias: alias.alias } })
  let externalId = `wi:${alias.id}`,
    endUserExternalId: string | undefined
  if (data.connectionStrategy === 'per_user') {
    const result = await ensureAuthenticatedWorkspaceEndUser(runtime, {
      orgId: c.get('orgId'),
      workspaceId: data.workspaceId,
      authUserId: c.get('userId')!,
    })
    if ('quota' in result)
      return errorResponse(
        c,
        403,
        'Your workspace cannot add another user on this plan.',
        'QUOTA_EXCEEDED',
        result.quota,
      )
    endUserExternalId = result.endUser.externalId || undefined
    if (!endUserExternalId)
      return errorResponse(
        c,
        409,
        'Your linked account needs an external identity before reconnecting.',
        'IDENTITY_SETUP_REQUIRED',
      )
    externalId = workspaceIntegrationUserConnectionExternalId({
      endUserId: result.endUser.id,
      workspaceIntegrationId: alias.id,
    })
    const previous = await db
      .select({ externalId: connections.externalId })
      .from(connections)
      .where(
        and(
          eq(connections.orgId, c.get('orgId')),
          eq(connections.workspaceId, data.workspaceId),
          eq(connections.scope, 'USER'),
          eq(connections.endUserId, result.endUser.id),
          eq(connections.integrationName, integrationName),
          isNull(connections.suspendedAt),
          authMethodKey ? eq(connections.authMethodKey, authMethodKey) : undefined,
        ),
      )
    const canonical = previous.filter(row => row.externalId === externalId)
    if (canonical.length > 1 || (!canonical.length && previous.length > 1))
      return errorResponse(c, 409, 'We could not determine which account applies. Review the app settings before continuing.', 'CONNECTION_AMBIGUOUS')
    if (!canonical.length && previous.length === 1) {
      const legacy = `${result.endUser.id}_${alias.id}`
      if (previous[0].externalId !== legacy) {
        const matchingAliases = await db.select({ id: workspaceIntegrations.id }).from(workspaceIntegrations).where(and(eq(workspaceIntegrations.workspaceId, data.workspaceId), eq(workspaceIntegrations.integrationName, integrationName)))
        if (matchingAliases.length !== 1)
          return errorResponse(c, 409, 'We could not determine which account applies. Review the app settings before continuing.', 'CONNECTION_AMBIGUOUS')
      }
      externalId = previous[0].externalId
    }
  } else if (alias.connectionId) {
    const [existing] = await db
      .select()
      .from(connections)
      .where(
        and(
          eq(connections.id, alias.connectionId),
          eq(connections.orgId, c.get('orgId')),
          eq(connections.workspaceId, data.workspaceId),
          eq(connections.scope, 'WORKSPACE'),
          isNull(connections.endUserId),
          eq(connections.integrationName, integrationName),
        ),
      )
      .limit(1)
    if (!existing || (alias.authMethodKey && existing.authMethodKey !== alias.authMethodKey))
      return errorResponse(
        c,
        409,
        'This shared app uses an advanced connection. Manage it in Developer platform.',
        'ADVANCED_APP_CONFIGURATION',
      )
    externalId = existing.externalId
  }
  return createHostedConnectToken(c, {
    workspaceId: data.workspaceId,
    workspaceIntegrationId: alias.id,
    integrationName,
    authMethodKey,
    connectionName: alias.displayName || metadata.displayName || integrationName,
    externalId,
    endUserId: endUserExternalId,
    scope: data.connectionStrategy === 'fixed' ? 'WORKSPACE' : 'USER',
    oauthAppMode: alias.oauthAppMode as 'weavz_managed' | 'custom' | undefined,
    oauthAppId: alias.oauthAppId || undefined,
  })
})

route.post('/api/v1/personal/apps/disconnect', requireOrg, async (c) => {
  const csrf = requireSessionSameOrigin(c)
  if (csrf) return csrf
  const parsed = disconnectSchema.safeParse(await c.req.json())
  if (!parsed.success)
    return errorResponse(
      c,
      400,
      'Invalid request',
      'VALIDATION_ERROR',
      zodErrorDetails(parsed.error),
    )
  const { workspaceId, workspaceIntegrationId, connectionId } = parsed.data
  const denied = await personalScope(c, workspaceId)
  if (denied) return denied
  const runtime = c.get('runtime'),
    orgId = c.get('orgId')
  let deletedConnection: typeof connections.$inferSelect | undefined
  const result = await runtime.db.transaction(async (tx) => {
    const [alias] = await tx
      .select()
      .from(workspaceIntegrations)
      .where(
        and(
          eq(workspaceIntegrations.id, workspaceIntegrationId),
          eq(workspaceIntegrations.workspaceId, workspaceId),
        ),
      )
      .limit(1)
      .for('update')
    if (!alias) return 'NOT_FOUND' as const
    if (alias.connectionStrategy === 'per_user_with_fallback')
      return 'ADVANCED_APP_CONFIGURATION' as const
    if (alias.connectionStrategy === 'fixed' && !manager(c)) return 'ORG_MANAGER_REQUIRED' as const
    const [connection] = await tx
      .select()
      .from(connections)
      .where(
        and(
          eq(connections.id, connectionId),
          eq(connections.orgId, orgId),
          eq(connections.workspaceId, workspaceId),
          eq(connections.integrationName, alias.integrationName),
        ),
      )
      .limit(1)
      .for('update')
    if (!connection || (alias.authMethodKey && connection.authMethodKey !== alias.authMethodKey))
      return 'CONNECTION_CHANGED' as const
    if (alias.connectionStrategy === 'fixed') {
      if (
        alias.connectionId !== connection.id ||
        connection.scope !== 'WORKSPACE' ||
        connection.endUserId
      )
        return 'CONNECTION_CHANGED' as const
      const [updated] = await tx
        .update(workspaceIntegrations)
        .set({ connectionId: null, updatedAt: new Date() })
        .where(
          and(
            eq(workspaceIntegrations.id, alias.id),
            eq(workspaceIntegrations.connectionId, connection.id),
          ),
        )
        .returning()
      if (!updated) return 'CONNECTION_CHANGED' as const
      await syncWorkspaceIntegrationToServers(tx as Database, updated)
      return 'DISCONNECTED' as const
    }
    const identity = await findAuthenticatedWorkspaceEndUser(tx as Database, {
      orgId,
      workspaceId,
      authUserId: c.get('userId')!,
    })
    if (!identity || connection.scope !== 'USER' || connection.endUserId !== identity.id)
      return 'CONNECTION_ACCESS_DENIED' as const
    const validExternalIds = [
      workspaceIntegrationUserConnectionExternalId({
        endUserId: identity.id,
        workspaceIntegrationId: alias.id,
      }),
      `${identity.id}_${alias.id}`,
    ]
    if (!validExternalIds.includes(connection.externalId)) {
      const aliases = await tx
        .select({ id: workspaceIntegrations.id })
        .from(workspaceIntegrations)
        .where(
          and(
            eq(workspaceIntegrations.workspaceId, workspaceId),
            eq(workspaceIntegrations.integrationName, alias.integrationName),
          ),
        )
      if (aliases.length !== 1) return 'CONNECTION_ACCESS_DENIED' as const
    }
    const [sharedReference] = await tx
      .select({ id: workspaceIntegrations.id })
      .from(workspaceIntegrations)
      .where(eq(workspaceIntegrations.connectionId, connection.id))
      .limit(1)
    if (sharedReference) return 'ADVANCED_APP_CONFIGURATION' as const
    ;[deletedConnection] = await tx
      .delete(connections)
      .where(
        and(
          eq(connections.id, connection.id),
          eq(connections.orgId, orgId),
          eq(connections.workspaceId, workspaceId),
          eq(connections.endUserId, identity.id),
          eq(connections.scope, 'USER'),
        ),
      )
      .returning()
    return 'DISCONNECTED' as const
  })
  if (result === 'DISCONNECTED') {
    if (deletedConnection) await revokeDeletedWakaTimeConnections(runtime.db, runtime.config.encryptionKey, [deletedConnection])
    return c.json({ disconnected: true })
  }
  const status =
    result === 'NOT_FOUND'
      ? 404
      : ['ORG_MANAGER_REQUIRED', 'CONNECTION_ACCESS_DENIED'].includes(result)
        ? 403
        : 409
  const message =
    result === 'ORG_MANAGER_REQUIRED'
      ? 'An owner or admin must disconnect a team app.'
      : result === 'ADVANCED_APP_CONFIGURATION'
        ? 'This account has advanced routing. Review it in Developer platform.'
        : 'This app’s connection changed. Refresh your apps before trying again.'
  return errorResponse(c, status, message, result)
})

route.post('/api/v1/personal/setup', async (c) => {
  const csrf = requireSessionSameOrigin(c)
  if (csrf) return csrf
  const auth = c.get('auth'),
    runtime = c.get('runtime')
  const session = await auth?.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Sign in to start setup', 'UNAUTHENTICATED')
  const body = z
    .object({})
    .strict()
    .safeParse(await c.req.json())
  if (!body.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR')
  let result
  try { result = await runtime.db.transaction(
    async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-setup:${session.user.id}`}, 0))`,
      )
      const [fresh] = await tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.id, session.session.id),
            eq(sessions.userId, session.user.id),
            gt(sessions.expiresAt, new Date()),
          ),
        )
        .limit(1)
      if (!fresh) return { error: 'SESSION_EXPIRED' as const }
      const memberships = await tx
        .select({ orgId: members.organizationId })
        .from(members)
        .where(eq(members.userId, session.user.id))
        .orderBy(asc(members.createdAt), asc(members.id))
      let orgId = fresh.activeOrganizationId
      if (orgId && !memberships.some((row) => row.orgId === orgId))
        return { error: 'MEMBERSHIP_REQUIRED' as const }
      if (!orgId && memberships.length > 1) return { error: 'CHOOSE_ORGANIZATION' as const }
      if (!orgId) orgId = memberships[0]?.orgId || null
      if (!orgId) {
        orgId = crypto.randomUUID()
        await tx
          .insert(organizations)
          .values({
            id: orgId,
            name: session.user.name?.trim() ? `${session.user.name.trim()}'s space` : 'My space',
            slug: `my-ai-${crypto.randomUUID().slice(0, 12)}`,
          })
        await tx
          .insert(members)
          .values({
            id: crypto.randomUUID(),
            organizationId: orgId,
            userId: session.user.id,
            role: 'owner',
          })
      }
      const context = await setupProjectContext(tx, runtime, {
        orgId, userId: session.user.id, sessionId: fresh.id, personal: true,
      })
      await tx
        .update(sessions)
        .set({ activeOrganizationId: orgId, updatedAt: new Date() })
        .where(and(eq(sessions.id, fresh.id), eq(sessions.userId, session.user.id)))
      return { orgId, workspaceId: context.workspaceId }
    },
    { isolationLevel: 'read committed' },
  ) } catch (error) {
    if (!(error instanceof ProjectContextError)) throw error
    return errorResponse(c, error.status, error.message, error.code, error.details)
  }
  if (result.error)
    return errorResponse(
      c,
      result.error === 'SESSION_EXPIRED' ? 401 : result.error === 'CHOOSE_ORGANIZATION' ? 409 : 403,
      result.error === 'CHOOSE_ORGANIZATION'
        ? 'Choose an organization before continuing.'
        : 'Your account cannot create this workspace.',
      result.error,
    )
  return c.json(result)
})

export default route
