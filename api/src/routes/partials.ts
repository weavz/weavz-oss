import { Hono } from 'hono'
import { inputPartials, mcpServers, mcpServerTools, type Database } from '@weavz/core/db'
import { eq, and, isNull, inArray, sql } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { createPartialSchema, setPartialDefaultSchema, updatePartialSchema } from '../schemas/partials'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { resolveWorkspaceIntegrationTarget, WorkspaceIntegrationTargetError } from '../lib/workspaces/integration-target'
import { requestActivitySource } from '../lib/activity/source'
import { requireSessionManager } from '../lib/approvals/management'
import { requireSessionSameOrigin } from '../lib/connections/session-authority'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, isUniqueViolation, requiredUuidParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

async function requirePartialWorkspaceAccess(c: AppContext, workspaceId: string): Promise<Response | null> {
  const orgId = c.get('orgId')
  const { db } = c.get('runtime')
  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  return null
}

function partialScopeConditions(actionName?: string | null, triggerName?: string | null) {
  if (actionName) {
    return [eq(inputPartials.actionName, actionName), isNull(inputPartials.triggerName)]
  }
  if (triggerName) {
    return [isNull(inputPartials.actionName), eq(inputPartials.triggerName, triggerName)]
  }
  return [isNull(inputPartials.actionName), isNull(inputPartials.triggerName)]
}

function partialAliasConditions(workspaceIntegrationId?: string | null, integrationAlias?: string | null) {
  if (workspaceIntegrationId) return [eq(inputPartials.workspaceIntegrationId, workspaceIntegrationId)]
  if (integrationAlias) return [eq(inputPartials.integrationAlias, integrationAlias)]
  return [isNull(inputPartials.integrationAlias)]
}

type PartialDefaultScope = {
  workspaceId: string
  integrationName: string
  workspaceIntegrationId?: string | null
  integrationAlias?: string | null
  actionName?: string | null
  triggerName?: string | null
}

async function withPartialDefaultLock<T>(db: Database, workspaceId: string, action: (tx: Database) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`input-partial-defaults:${workspaceId}`}, 0))`)
    return action(tx as Database)
  }, { isolationLevel: 'read committed' })
}

async function clearPartialDefault(tx: Database, scope: PartialDefaultScope) {
  await tx.update(inputPartials)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(and(
      eq(inputPartials.workspaceId, scope.workspaceId),
      eq(inputPartials.isDefault, true),
      eq(inputPartials.integrationName, scope.integrationName),
      ...partialAliasConditions(scope.workspaceIntegrationId, scope.integrationAlias),
      ...partialScopeConditions(scope.actionName, scope.triggerName),
    ))
}

route.post('/api/v1/partials', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  if (c.get('authContext')?.authMethod === 'session') {
    const csrf = requireSessionSameOrigin(c)
    if (csrf) return csrf
  }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.json()
  const parsed = createPartialSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const {
    workspaceId,
    workspaceIntegrationId,
    integrationName,
    integrationAlias,
    actionName,
    triggerName,
    name,
    description,
    values,
    enforcedKeys,
    isDefault,
  } = parsed.data

  const workspaceAccess = await requirePartialWorkspaceAccess(c, workspaceId)
  if (workspaceAccess) return workspaceAccess

  const meta = await getIntegrationMetadata(integrationName)
  if (!meta) return errorResponse(c, 404, `Integration not found: ${integrationName}`, 'INTEGRATION_NOT_FOUND')

  let configuredIntegration
  try {
    configuredIntegration = await resolveWorkspaceIntegrationTarget(db, {
      workspaceId,
      integrationName,
      workspaceIntegrationId,
      integrationAlias,
      requireTarget: true,
      missingMessage: 'Add this integration to the workspace before creating a partial for it',
    })
  } catch (err) {
    if (err instanceof WorkspaceIntegrationTargetError) {
      return errorResponse(c, err.status, err.message, err.code, err.details)
    }
    throw err
  }
  if (!configuredIntegration) {
    return errorResponse(c, 400, 'Add this integration to the workspace before creating a partial for it', 'INTEGRATION_NOT_CONFIGURED')
  }

  if (actionName) {
    if (!meta.actions[actionName]) {
      return errorResponse(c, 400, `Action not found: ${actionName}`, 'ACTION_NOT_FOUND')
    }

    const enabledActions = configuredIntegration.enabledActions as string[] | null
    const actionEnabled = !enabledActions || enabledActions.includes(actionName)

    if (!actionEnabled) {
      return errorResponse(c, 400, 'This action is not enabled for the selected workspace integration', 'ACTION_NOT_ENABLED')
    }
  }

  if (triggerName && !meta.triggers[triggerName]) {
    return errorResponse(c, 400, `Trigger not found: ${triggerName}`, 'TRIGGER_NOT_FOUND')
  }

  let partial: typeof inputPartials.$inferSelect
  try {
    const create = async (tx: Database) => {
      if (isDefault) {
        await clearPartialDefault(tx, {
          workspaceId, integrationName,
          workspaceIntegrationId: configuredIntegration.id,
          integrationAlias: configuredIntegration.alias,
          actionName, triggerName,
        })
      }
      const [created] = await tx.insert(inputPartials).values({
        orgId, workspaceId, integrationName,
        workspaceIntegrationId: configuredIntegration.id,
        integrationAlias: configuredIntegration.alias,
        actionName: actionName || null,
        triggerName: triggerName || null,
        name, description, values, enforcedKeys, isDefault,
      }).returning()
      return created
    }
    partial = isDefault
      ? await withPartialDefaultLock(db, workspaceId, create)
      : await create(db)

    const logPromise = logActivity(db, {
      orgId, type: 'partial.created', integrationName,
      actionName: actionName || undefined,
      triggerName: triggerName || undefined,
      resourceId: partial.id, status: 'success', userId: c.get('userId'),
      workspaceId,
      metadata: {
        source: requestSource,
        name,
        integrationAlias: configuredIntegration.alias,
        workspaceIntegrationId: configuredIntegration.id,
        isDefault,
        enforcedKeyCount: enforcedKeys.length,
        scope: actionName ? 'action' : triggerName ? 'trigger' : 'integration',
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ partial }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'A partial with this name already exists in this workspace', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/partials', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const workspaceId = c.req.query('workspaceId')
  if (!workspaceId) return errorResponse(c, 400, 'workspaceId query parameter is required', 'MISSING_WORKSPACE_ID')

  const workspaceAccess = await requirePartialWorkspaceAccess(c, workspaceId)
  if (workspaceAccess) return workspaceAccess

  const conditions = [
    eq(inputPartials.orgId, orgId),
    eq(inputPartials.workspaceId, workspaceId),
  ]

  const integrationName = c.req.query('integrationName')
  if (integrationName) conditions.push(eq(inputPartials.integrationName, integrationName))

  const workspaceIntegrationId = c.req.query('workspaceIntegrationId')
  const integrationAlias = c.req.query('integrationAlias')
  if (workspaceIntegrationId && integrationAlias) {
    return errorResponse(c, 400, 'Use either workspaceIntegrationId or integrationAlias, not both', 'VALIDATION_ERROR')
  }
  if (workspaceIntegrationId) conditions.push(eq(inputPartials.workspaceIntegrationId, workspaceIntegrationId))
  if (integrationAlias) conditions.push(eq(inputPartials.integrationAlias, integrationAlias))

  const actionName = c.req.query('actionName')
  const triggerName = c.req.query('triggerName')
  if (actionName && triggerName) {
    return errorResponse(c, 400, 'Use either actionName or triggerName, not both', 'VALIDATION_ERROR')
  }
  if (actionName) conditions.push(...partialScopeConditions(actionName, null))
  if (triggerName) conditions.push(...partialScopeConditions(null, triggerName))

  const partials = await db.select().from(inputPartials)
    .where(and(...conditions))
    .orderBy(inputPartials.createdAt)

  return c.json({ partials, total: partials.length })
})

route.get('/api/v1/partials/:id', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const [partial] = await db.select().from(inputPartials)
    .where(and(eq(inputPartials.id, id), eq(inputPartials.orgId, orgId)))
    .limit(1)

  if (!partial) return errorResponse(c, 404, 'Partial not found', 'NOT_FOUND')

  const workspaceAccess = await requirePartialWorkspaceAccess(c, partial.workspaceId)
  if (workspaceAccess) return workspaceAccess

  return c.json({ partial })
})

route.patch('/api/v1/partials/:id', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  if (c.get('authContext')?.authMethod === 'session') {
    const csrf = requireSessionSameOrigin(c)
    if (csrf) return csrf
  }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const body = await c.req.json()
  const parsed = updatePartialSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const [existing] = await db.select().from(inputPartials)
    .where(and(eq(inputPartials.id, id), eq(inputPartials.orgId, orgId)))
    .limit(1)

  if (!existing) return errorResponse(c, 404, 'Partial not found', 'NOT_FOUND')

  const workspaceAccess = await requirePartialWorkspaceAccess(c, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const updates = parsed.data

  try {
    const update = async (tx: Database) => {
      if (updates.isDefault === true) await clearPartialDefault(tx, {
        workspaceId: existing.workspaceId,
        integrationName: existing.integrationName,
        workspaceIntegrationId: existing.workspaceIntegrationId,
        integrationAlias: existing.integrationAlias,
        actionName: existing.actionName,
        triggerName: existing.triggerName,
      })
      const [changed] = await tx.update(inputPartials)
        .set({ ...updates, updatedAt: new Date() })
        .where(eq(inputPartials.id, id))
        .returning()
      if (!changed) throw new Error('Saved inputs changed while applying the update.')
      return changed
    }
    const updated = updates.isDefault === true
      ? await withPartialDefaultLock(db, existing.workspaceId, update)
      : await update(db)

    const logPromise = logActivity(db, {
      orgId, type: 'partial.updated', integrationName: existing.integrationName,
      actionName: existing.actionName || undefined,
      triggerName: existing.triggerName || undefined,
      resourceId: id, status: 'success', userId: c.get('userId'),
      workspaceId: existing.workspaceId,
      metadata: {
        source: requestSource,
        name: updated.name,
        integrationAlias: existing.integrationAlias,
        workspaceIntegrationId: existing.workspaceIntegrationId,
        isDefault: updated.isDefault,
        enforcedKeyCount: Array.isArray(updated.enforcedKeys) ? updated.enforcedKeys.length : 0,
        scope: existing.actionName ? 'action' : existing.triggerName ? 'trigger' : 'integration',
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ partial: updated })
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'A partial with this name already exists in this workspace', 'DUPLICATE')
    throw error
  }
})

route.delete('/api/v1/partials/:id', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  if (c.get('authContext')?.authMethod === 'session') {
    const csrf = requireSessionSameOrigin(c)
    if (csrf) return csrf
  }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const [existing] = await db.select().from(inputPartials)
    .where(and(eq(inputPartials.id, id), eq(inputPartials.orgId, orgId)))
    .limit(1)

  if (!existing) return errorResponse(c, 404, 'Partial not found', 'NOT_FOUND')

  const workspaceAccess = await requirePartialWorkspaceAccess(c, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  await db.delete(inputPartials).where(eq(inputPartials.id, id))

  // Orphan cleanup: scrub ID from all mcpServerTools.partialIds arrays in the same org
  const orgServers = await db.select({ id: mcpServers.id }).from(mcpServers)
    .where(eq(mcpServers.orgId, orgId))
  if (orgServers.length > 0) {
    const serverIds = orgServers.map(s => s.id)
    const tools = await db.select().from(mcpServerTools)
      .where(inArray(mcpServerTools.mcpServerId, serverIds))
    for (const tool of tools) {
      const pids = tool.partialIds as string[] | null
      if (pids && pids.includes(id)) {
        const newPids = pids.filter(pid => pid !== id)
        await db.update(mcpServerTools)
          .set({ partialIds: newPids.length > 0 ? newPids : null })
          .where(eq(mcpServerTools.id, tool.id))
      }
    }
  }

  const logPromise = logActivity(db, {
    orgId, type: 'partial.deleted', integrationName: existing.integrationName,
    actionName: existing.actionName || undefined,
    triggerName: existing.triggerName || undefined,
    resourceId: id, status: 'success', userId: c.get('userId'),
    workspaceId: existing.workspaceId,
    metadata: {
      source: requestSource,
      name: existing.name,
      integrationAlias: existing.integrationAlias,
      workspaceIntegrationId: existing.workspaceIntegrationId,
      scope: existing.actionName ? 'action' : existing.triggerName ? 'trigger' : 'integration',
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ deleted: true, id })
})

route.post('/api/v1/partials/:id/set-default', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  if (c.get('authContext')?.authMethod === 'session') {
    const csrf = requireSessionSameOrigin(c)
    if (csrf) return csrf
  }
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR')
  }
  const parsed = setPartialDefaultSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const { isDefault } = parsed.data
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const [existing] = await db.select().from(inputPartials)
    .where(and(eq(inputPartials.id, id), eq(inputPartials.orgId, orgId)))
    .limit(1)

  if (!existing) return errorResponse(c, 404, 'Partial not found', 'NOT_FOUND')

  const workspaceAccess = await requirePartialWorkspaceAccess(c, existing.workspaceId)
  if (workspaceAccess) return workspaceAccess

  const update = async (tx: Database) => {
    if (isDefault) await clearPartialDefault(tx, {
      workspaceId: existing.workspaceId,
      integrationName: existing.integrationName,
      workspaceIntegrationId: existing.workspaceIntegrationId,
      integrationAlias: existing.integrationAlias,
      actionName: existing.actionName,
      triggerName: existing.triggerName,
    })
    const [changed] = await tx.update(inputPartials)
      .set({ isDefault, updatedAt: new Date() })
      .where(eq(inputPartials.id, id))
      .returning()
    if (!changed) throw new Error('Saved inputs changed while applying the default.')
    return changed
  }
  const updated = isDefault
    ? await withPartialDefaultLock(db, existing.workspaceId, update)
    : await update(db)

  const logPromise = logActivity(db, {
    orgId, type: 'partial.set_default', integrationName: existing.integrationName,
    actionName: existing.actionName || undefined,
    triggerName: existing.triggerName || undefined,
    resourceId: id, status: 'success', userId: c.get('userId'),
    workspaceId: existing.workspaceId,
    metadata: {
      source: requestSource,
      name: existing.name,
      integrationAlias: existing.integrationAlias,
      workspaceIntegrationId: existing.workspaceIntegrationId,
      isDefault,
      scope: existing.actionName ? 'action' : existing.triggerName ? 'trigger' : 'integration',
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ partial: updated })
})

export default route
