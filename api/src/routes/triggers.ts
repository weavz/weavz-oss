import { Hono } from 'hono'
import { paginationQuerySchema } from '../schemas/pagination'
import { triggerSources, webhookDeliveries } from '@weavz/core/db'
import { eq, and, sql, inArray, desc } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { getAllowedWorkspaceIds } from '@weavz/core/auth'
import { getPollingMinInterval, getOrgPlan, getPlanLimits, isBillingEnforced } from '@weavz/core/billing'
import { getIntegrationMetadata, getIntegrationTrigger } from '@weavz/core/integrations'
import { enableTrigger, disableTrigger } from '../lib/triggers/trigger-source'
import { TriggerStrategy } from '../lib/types/trigger'
import {
  PartialNotFoundError,
  PartialScopeMismatchError,
  resolveDefaultPartials,
  resolveOperationPartials,
  mergePartialValues,
} from '../lib/partials/resolve'
import { applyPropertyDefaults } from '../lib/actions/defaults'
import { resolveTriggerEndUserId } from '../lib/triggers/end-user'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { resolveWorkspaceIntegrationTarget, WorkspaceIntegrationTargetError, type WorkspaceIntegrationTarget } from '../lib/workspaces/integration-target'
import { observabilityPayload } from '../lib/observability/propagation'
import { requestActivitySource } from '../lib/activity/source'
import { enableTriggerSchema } from '../schemas/triggers'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

route.post('/api/v1/triggers/enable', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime
  const body = await c.req.json()
  const parsed = enableTriggerSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const {
    integrationName, triggerName, callbackUrl, callbackHeaders, callbackMetadata,
    connectionExternalId, authMethodKey, workspaceId, workspaceIntegrationId, integrationAlias, endUserId, simulate, pollingIntervalMinutes,
    input: rawTriggerInput, partialIds: triggerPartialIds,
  } = parsed.data
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  let integrationTrigger = await getIntegrationTrigger(integrationName, triggerName)

  // Fallback: on CF Workers, npm-only integrations can't be loaded directly.
  // Use metadata cache to get trigger type + renewConfiguration so we can still enable.
  let triggerTypeFromCache: string | undefined
  let renewConfigFromCache: { cronExpression: string } | undefined
  if (!integrationTrigger) {
    const metadata = await getIntegrationMetadata(integrationName)
    const triggerMeta = metadata?.triggers[triggerName]
    if (!triggerMeta) return errorResponse(c, 404, `Trigger not found: ${integrationName}/${triggerName}`, 'TRIGGER_NOT_FOUND')
    triggerTypeFromCache = triggerMeta.type
    renewConfigFromCache = triggerMeta.renewConfiguration
  }

  const resolvedTriggerType = integrationTrigger?.type ?? triggerTypeFromCache ?? 'WEBHOOK'
  const resolvedRenewConfig = integrationTrigger?.renewConfiguration
    ? { cronExpression: (integrationTrigger.renewConfiguration as Record<string, string>).cronExpression }
    : renewConfigFromCache

  if (resolvedTriggerType === 'POLLING' && isBillingEnforced(runtime.config)) {
    const plan = await getOrgPlan(db, cache, orgId)
    const limits = getPlanLimits(plan)
    const minInterval = getPollingMinInterval(limits)
    const requestedIntervalMin = (body as Record<string, unknown>).pollingIntervalMinutes as number | undefined
    if (requestedIntervalMin !== undefined && requestedIntervalMin < minInterval) {
      return errorResponse(c, 403, `Polling interval too short: ${requestedIntervalMin}min (minimum ${minInterval}min on ${plan} plan)`, 'POLLING_INTERVAL_TOO_SHORT', {
        requested: requestedIntervalMin,
        minimum: minInterval,
        plan,
      })
    }
  }

  // Resolve endUserId string → end_users UUID
  let resolvedEndUserId: string | null
  try {
    resolvedEndUserId = await resolveTriggerEndUserId(db, { orgId, workspaceId, externalId: endUserId })
  } catch (error) {
    if (error instanceof Error && error.message === 'END_USER_NOT_FOUND') {
      return errorResponse(c, 404, 'End user not found in this workspace', 'END_USER_NOT_FOUND')
    }
    throw error
  }

  let workspaceIntegration: WorkspaceIntegrationTarget | null = null
  try {
    workspaceIntegration = await resolveWorkspaceIntegrationTarget(db, {
      workspaceId,
      integrationName,
      workspaceIntegrationId,
      integrationAlias,
    })
  } catch (err) {
    if (err instanceof WorkspaceIntegrationTargetError) {
      return errorResponse(c, err.status, err.message, err.code, err.details)
    }
    throw err
  }

  const connectionResolve: Record<string, unknown> = { orgId, workspaceId, integrationName }
  if (workspaceIntegration) {
    connectionResolve.workspaceIntegrationId = workspaceIntegration.id
    connectionResolve.authMethodKey = workspaceIntegration.authMethodKey
  } else if (authMethodKey) {
    connectionResolve.authMethodKey = authMethodKey
  }
  if (resolvedEndUserId) connectionResolve.endUserId = resolvedEndUserId
  if (connectionExternalId) connectionResolve.externalId = connectionExternalId

  let triggerResolvedPartials: import('@weavz/core/db').InputPartial[] = []
  const targetIntegrationAlias = workspaceIntegration?.alias || integrationAlias || null
  if (triggerPartialIds !== undefined) {
    try {
      triggerResolvedPartials = await resolveOperationPartials(db, orgId, workspaceId, triggerPartialIds, integrationName, 'trigger', triggerName, targetIntegrationAlias)
    } catch (err) {
      if (err instanceof PartialScopeMismatchError) {
        return errorResponse(c, 400, err.message, 'PARTIAL_MISMATCH')
      }
      if (err instanceof PartialNotFoundError) {
        return errorResponse(c, 404, err.message, 'PARTIAL_NOT_FOUND')
      }
      throw err
    }
  } else {
    triggerResolvedPartials = await resolveDefaultPartials(db, workspaceId, integrationName, 'trigger', triggerName, targetIntegrationAlias)
  }
  const triggerMetadata = (await getIntegrationMetadata(integrationName))?.triggers[triggerName]
  const triggerInputDefaults = applyPropertyDefaults(triggerMetadata?.props, {})
  const triggerInput = mergePartialValues(triggerInputDefaults, triggerResolvedPartials, rawTriggerInput)

  const triggerSource = await enableTrigger(db, runtime, {
    orgId,
    integrationName,
    triggerName,
    triggerType: resolvedTriggerType as TriggerStrategy,
    simulate,
    pollingIntervalMinutes,
    callbackUrl,
    callbackHeaders,
    callbackMetadata: { ...callbackMetadata, triggerInput },
    connectionResolve,
    renewConfiguration: resolvedRenewConfig,
    observability: observabilityPayload(c.get('observability')),
  })

  // Activity logs are critical for audit trail - await to ensure persistence
  await logActivity(db, {
    orgId, type: 'trigger.enabled', integrationName, triggerName,
    resourceId: triggerSource.id, status: 'success', userId: c.get('userId'),
    workspaceId,
    metadata: {
      source: requestSource,
      triggerType: resolvedTriggerType,
      integrationAlias: workspaceIntegration?.alias ?? integrationAlias ?? null,
      workspaceIntegrationId: workspaceIntegration?.id ?? null,
      partialIds: triggerResolvedPartials.map(partial => partial.id),
      simulate,
      pollingIntervalMinutes: pollingIntervalMinutes || null,
    },
  })

  return c.json({
    triggerSource: {
      id: triggerSource.id,
      orgId: triggerSource.orgId,
      triggerType: triggerSource.triggerType,
      integrationName: triggerSource.integrationName,
      triggerName: triggerSource.triggerName,
      workspaceId,
      workspaceIntegrationId: workspaceIntegration?.id ?? null,
      integrationAlias: workspaceIntegration?.alias ?? integrationAlias ?? null,
      webhookUrl: triggerSource.webhookPath
        ? `${runtime.config.publicUrl}/api/v1/webhooks/${triggerSource.webhookPath}`
        : undefined,
      callbackUrl: triggerSource.callbackUrl,
      createdAt: triggerSource.createdAt,
    },
  }, 201)
})

route.get('/api/v1/triggers', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const pagination = paginationQuerySchema.safeParse(c.req.query())
  if (!pagination.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(pagination.error))
  const { limit, offset } = pagination.data
  const workspaceId = c.req.query('workspaceId')

  if (workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  const conditions: any[] = [eq(triggerSources.orgId, orgId)]
  if (workspaceId) {
    conditions.push(sql`${triggerSources.connectionResolve}->>'workspaceId' = ${workspaceId}`)
  }

  const allowedIds = getAllowedWorkspaceIds(c.get('authContext'))
  if (allowedIds && !workspaceId) {
    const placeholders = allowedIds.map(id => sql`${id}`)
    conditions.push(allowedIds.length === 0 ? sql`false` : sql`${triggerSources.connectionResolve}->>'workspaceId' IN (${sql.join(placeholders, sql`, `)})`)
  }

  const [sources, countRows] = await Promise.all([
    db.select().from(triggerSources)
      .where(and(...conditions))
      .orderBy(desc(triggerSources.createdAt), desc(triggerSources.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)::int` })
      .from(triggerSources)
      .where(and(...conditions)),
  ])
  const total = countRows?.[0]?.total ?? sources.length
  const triggerSourceIds = sources.map(s => s.id)
  const latestDeliveries = new Map<string, {
    status: string
    httpStatus: number | null
    errorMessage: string | null
    attempt: number
    createdAt: Date
    deliveredAt: Date | null
  }>()

  if (triggerSourceIds.length > 0) {
    const deliveryRows = await db.select({
      triggerSourceId: webhookDeliveries.triggerSourceId,
      status: webhookDeliveries.status,
      httpStatus: webhookDeliveries.httpStatus,
      errorMessage: webhookDeliveries.errorMessage,
      attempt: webhookDeliveries.attempt,
      createdAt: webhookDeliveries.createdAt,
      deliveredAt: webhookDeliveries.deliveredAt,
    })
      .from(webhookDeliveries)
      .where(and(
        eq(webhookDeliveries.orgId, orgId),
        inArray(webhookDeliveries.triggerSourceId, triggerSourceIds),
      ))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(Math.max(triggerSourceIds.length * 5, 10))

    for (const delivery of deliveryRows) {
      if (!latestDeliveries.has(delivery.triggerSourceId)) {
        latestDeliveries.set(delivery.triggerSourceId, {
          status: delivery.status,
          httpStatus: delivery.httpStatus,
          errorMessage: delivery.errorMessage,
          attempt: delivery.attempt,
          createdAt: delivery.createdAt,
          deliveredAt: delivery.deliveredAt,
        })
      }
    }
  }

  return c.json({
    triggers: sources.map(s => {
      const latestDelivery = latestDeliveries.get(s.id) ?? null
      return {
        id: s.id,
        orgId: s.orgId,
        triggerType: s.triggerType,
        integrationName: s.integrationName,
        triggerName: s.triggerName,
        workspaceId: (s.connectionResolve as { workspaceId?: string } | null)?.workspaceId ?? null,
        workspaceIntegrationId: (s.connectionResolve as { workspaceIntegrationId?: string } | null)?.workspaceIntegrationId ?? null,
        webhookUrl: s.webhookPath
          ? `${runtime.config.publicUrl}/api/v1/webhooks/${s.webhookPath}`
          : undefined,
        callbackUrl: s.callbackUrl,
        simulate: s.simulate,
        createdAt: s.createdAt,
        lastDelivery: latestDelivery,
      }
    }),
    total,
  })
})

route.post('/api/v1/triggers/disable', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const { triggerSourceId } = await c.req.json()
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  if (!triggerSourceId) return errorResponse(c, 400, 'triggerSourceId required', 'MISSING_ID')

  const [source] = await db.select().from(triggerSources)
    .where(and(eq(triggerSources.id, triggerSourceId), eq(triggerSources.orgId, orgId)))
    .limit(1)

  if (!source) return errorResponse(c, 404, 'Trigger source not found', 'NOT_FOUND')

  const sourceWorkspaceId = (source.connectionResolve as { workspaceId?: unknown } | null)?.workspaceId
  if (typeof sourceWorkspaceId === 'string') {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, sourceWorkspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  } else if (getAllowedWorkspaceIds(c.get('authContext'))) {
    return errorResponse(c, 403, 'Workspace-scoped credentials cannot disable org-scoped triggers', 'SCOPE_DENIED')
  }

  await disableTrigger(db, runtime, triggerSourceId, observabilityPayload(c.get('observability')))

  // Activity logs are critical for audit trail - await to ensure persistence
  await logActivity(db, {
    orgId, type: 'trigger.disabled', integrationName: source.integrationName,
    triggerName: source.triggerName, resourceId: triggerSourceId,
    status: 'success', userId: c.get('userId'),
    workspaceId: typeof sourceWorkspaceId === 'string' ? sourceWorkspaceId : undefined,
    metadata: {
      source: requestSource,
      triggerType: source.triggerType,
    },
  })

  return c.json({ disabled: true, triggerSourceId })
})

route.post('/api/v1/triggers/test', requireOrg, async (c: AppContext) => {
  const { integrationName, triggerName } = await c.req.json()

  if (!integrationName || !triggerName) {
    return errorResponse(c, 400, 'integrationName and triggerName required', 'MISSING_FIELDS')
  }

  const metadata = await getIntegrationMetadata(integrationName)
  if (!metadata) return errorResponse(c, 404, `Integration not found: ${integrationName}`, 'INTEGRATION_NOT_FOUND')

  const triggerMeta = metadata.triggers[triggerName]
  if (!triggerMeta) return errorResponse(c, 404, `Trigger not found: ${integrationName}/${triggerName}`, 'TRIGGER_NOT_FOUND')

  if (triggerMeta.sampleData) {
    return c.json({ sampleData: triggerMeta.sampleData })
  }

  return c.json({ sampleData: null, message: 'No sample data available for this trigger' })
})

export default route
