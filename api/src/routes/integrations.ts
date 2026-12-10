import { Hono } from 'hono'
import { listIntegrations, listIntegrationsSummary, getIntegrationMetadata, getRegisteredIntegrations, getIntegrationAction, getIntegrationTrigger, serializeProperty } from '@weavz/core/integrations'
import type { SerializedIntegrationProperty } from '@weavz/core/integrations'
import { endUsers } from '@weavz/core/db'
import { and, eq } from 'drizzle-orm'
import { propertyOptionsSchema, propertyResolveSchema } from '../schemas/integrations'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { resolveWorkspaceIntegrationTarget, WorkspaceIntegrationTargetError, type WorkspaceIntegrationTarget } from '../lib/workspaces/integration-target'
import { applyPropertyDefaults } from '../lib/actions/defaults'
import {
  PartialNotFoundError,
  PartialScopeMismatchError,
  mergePartialValues,
  resolveDefaultPartials,
  resolveOperationPartials,
} from '../lib/partials/resolve'
// Lazy-imported at runtime to avoid adding to startup bundle on CF Workers
// import { getShardBinding } from '../lib/shards/shard-router'
// import { resolvePropertyViaShard, resolveDynamicPropertyViaShard } from '../lib/shards/shard-executor'
// import { scopeAuthForAction } from '../lib/actions/scope-auth'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, requiredParam, zodErrorDetails } from './_helpers'
import { resolveConnectionObserved, resolveWorkspaceIntegrationConnectionObserved } from '../lib/observability/connections'
import { recordOperationSpan } from '../lib/observability/spans'

const route = new Hono<AppBindings>()

type PropertyAuthParams = {
  integrationName: string
  connectionExternalId?: string
  authMethodKey?: string
  workspaceId?: string
  workspaceIntegrationId?: string
  integrationAlias?: string
  endUserId?: string
}

async function resolvePropertyAuth(c: AppContext, params: PropertyAuthParams): Promise<{ auth: any; workspaceId?: string; integrationAlias?: string } | { response: Response }> {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  let resolvedWorkspaceId = params.workspaceId
  let selectedWorkspaceIntegration: WorkspaceIntegrationTarget | null = null

  if (params.workspaceIntegrationId || params.integrationAlias) {
    try {
      selectedWorkspaceIntegration = await resolveWorkspaceIntegrationTarget(db, {
        workspaceId: params.workspaceId,
        integrationName: params.integrationName,
        workspaceIntegrationId: params.workspaceIntegrationId,
        integrationAlias: params.integrationAlias,
      })
    } catch (err) {
      if (err instanceof WorkspaceIntegrationTargetError) {
        return { response: errorResponse(c, err.status, err.message, err.code, err.details) }
      }
      throw err
    }
    if (!selectedWorkspaceIntegration) return { response: errorResponse(c, 404, 'Workspace integration not found', 'WORKSPACE_INTEGRATION_NOT_FOUND') }

    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, selectedWorkspaceIntegration.workspaceId)
    if (!accessCheck.allowed) return { response: errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code) }

    resolvedWorkspaceId = selectedWorkspaceIntegration.workspaceId
  } else if (params.workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, params.workspaceId)
    if (!accessCheck.allowed) return { response: errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code) }
  }

  let resolvedEndUserId: string | undefined
  if (params.endUserId && !resolvedWorkspaceId) {
    return { response: errorResponse(c, 400, 'endUserId requires workspaceId or workspaceIntegrationId', 'END_USER_REQUIRES_WORKSPACE') }
  }
  if (params.endUserId && resolvedWorkspaceId) {
    const [eu] = await db.select({ id: endUsers.id }).from(endUsers)
      .where(and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, resolvedWorkspaceId), eq(endUsers.externalId, params.endUserId)))
      .limit(1)
    if (!eu) return { response: errorResponse(c, 404, 'End user not found in this workspace', 'END_USER_NOT_FOUND') }
    resolvedEndUserId = eu.id
  }

  let auth: any = null
  try {
    if (selectedWorkspaceIntegration) {
      auth = await resolveWorkspaceIntegrationConnectionObserved(runtime, selectedWorkspaceIntegration, {
        orgId,
        workspaceId: resolvedWorkspaceId,
        endUserId: resolvedEndUserId,
        connectionExternalId: params.connectionExternalId,
        workspaceIntegrationId: selectedWorkspaceIntegration.id,
      }, c.get('observability'), c.get('logger'))
    } else if (params.connectionExternalId || resolvedWorkspaceId || resolvedEndUserId) {
      auth = await resolveConnectionObserved(runtime, {
        integrationName: params.integrationName,
        externalId: params.connectionExternalId,
        orgId,
        workspaceId: resolvedWorkspaceId,
        endUserId: resolvedEndUserId,
        authMethodKey: params.authMethodKey,
      }, c.get('observability'), c.get('logger'))
    }
  } catch {
    // Many property resolvers do not need auth; leave auth null and let the resolver decide.
  }

  return { auth, workspaceId: resolvedWorkspaceId, integrationAlias: selectedWorkspaceIntegration?.alias || params.integrationAlias }
}

async function resolvePropertyInput(
  c: AppContext,
  params: {
    integrationName: string
    actionName?: string
    triggerName?: string
    workspaceId?: string
    integrationAlias?: string
    input?: Record<string, unknown>
    partialIds?: string[]
  },
): Promise<{ input: Record<string, unknown> } | { response: Response }> {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const operationName = params.actionName || params.triggerName
  const operationType = params.actionName ? 'action' : 'trigger'
  const runtimeInput = params.input || {}

  if (!operationName || !params.workspaceId) {
    if (params.partialIds?.length) {
      return { response: errorResponse(c, 400, 'partialIds require workspaceId or workspaceIntegrationId', 'PARTIAL_SCOPE_MISMATCH') }
    }
    return { input: runtimeInput }
  }

  try {
    const partials = params.partialIds !== undefined
      ? await resolveOperationPartials(db, orgId, params.workspaceId, params.partialIds, params.integrationName, operationType, operationName, params.integrationAlias)
      : await resolveDefaultPartials(db, params.workspaceId, params.integrationName, operationType, operationName, params.integrationAlias)
    const metadata = await getIntegrationMetadata(params.integrationName)
    const operationProps = params.actionName
      ? metadata?.actions[params.actionName]?.props
      : metadata?.triggers[params.triggerName!]?.props
    const defaults = applyPropertyDefaults(operationProps, {})
    return { input: mergePartialValues(defaults, partials, runtimeInput) }
  } catch (err) {
    if (err instanceof PartialScopeMismatchError) {
      return { response: errorResponse(c, 400, err.message, 'PARTIAL_MISMATCH') }
    }
    if (err instanceof PartialNotFoundError) {
      return { response: errorResponse(c, 404, err.message, 'PARTIAL_NOT_FOUND') }
    }
    throw err
  }
}

function serializeDynamicProperties(result: unknown): Record<string, SerializedIntegrationProperty> {
  const properties: Record<string, SerializedIntegrationProperty> = {}
  if (!result || typeof result !== 'object') return properties

  for (const [key, val] of Object.entries(result as Record<string, unknown>)) {
    const serialized = serializeProperty(val)
    properties[key] = {
      ...serialized,
      displayName: serialized.displayName || key,
    }
  }
  return properties
}

type PropertyResolutionKind = 'options' | 'dynamic'
type PropertyResolutionRuntime = 'local' | 'shard'

function safePropertyResolutionError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (
    message === 'NO_OPTIONS_FN' ||
    message === 'NO_PROPS_FN' ||
    message === 'NOT_DROPDOWN' ||
    message === 'NOT_DYNAMIC'
  ) {
    return new Error(message)
  }
  return new Error('Property resolution failed')
}

async function withIntegrationPropertySpan<T>(
  c: AppContext,
  attrs: {
    integrationName: string
    actionName?: string
    triggerName?: string
    propertyName: string
    workspaceId?: string
    kind: PropertyResolutionKind
    runtime: PropertyResolutionRuntime
  },
  operation: () => Promise<T>,
  errorFromResult?: (result: T) => unknown,
): Promise<T> {
  const runtime = c.get('runtime')
  const startedAt = Date.now()
  try {
    const result = await operation()
    const resultError = errorFromResult?.(result)
    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.integration.properties',
      startedAt,
      attributes: {
        'org.id': c.get('orgId'),
        'workspace.id': attrs.workspaceId,
        'integration.name': attrs.integrationName,
        'action.name': attrs.actionName,
        'trigger.name': attrs.triggerName,
        'property.name': attrs.propertyName,
        'property.kind': attrs.kind,
        'execution.runtime': attrs.runtime,
      },
      error: resultError ? safePropertyResolutionError(resultError) : undefined,
      alwaysExport: true,
    })
    return result
  } catch (error) {
    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.integration.properties',
      startedAt,
      attributes: {
        'org.id': c.get('orgId'),
        'workspace.id': attrs.workspaceId,
        'integration.name': attrs.integrationName,
        'action.name': attrs.actionName,
        'trigger.name': attrs.triggerName,
        'property.name': attrs.propertyName,
        'property.kind': attrs.kind,
        'execution.runtime': attrs.runtime,
      },
      error: safePropertyResolutionError(error),
      alwaysExport: true,
    })
    throw error
  }
}

route.get('/api/v1/integrations', async (c) => {
  const name = c.req.query('name')

  if (name) {
    const metadata = await getIntegrationMetadata(name)
    if (!metadata) return c.json({ error: 'Integration not found' }, 404)
    return c.json({ integration: metadata })
  }

  if (c.req.query('summary') === 'true') {
    const summaries = await listIntegrationsSummary()
    return c.json({ integrations: summaries, total: summaries.length, registered: getRegisteredIntegrations() })
  }

  const integrations = await listIntegrations()
  return c.json({ integrations, total: integrations.length, registered: getRegisteredIntegrations() })
})

route.post('/api/v1/integrations/:integrationName/properties/options', requireOrg, async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { config } = runtime
  const integrationName = requiredParam(c, 'integrationName')
  const body = await c.req.json()
  const parsed = propertyOptionsSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const { actionName, triggerName, propertyName, connectionExternalId, authMethodKey, workspaceId, workspaceIntegrationId, integrationAlias, endUserId, input, partialIds, searchValue } = parsed.data
  const resolvedAuth = await resolvePropertyAuth(c, { integrationName, connectionExternalId, authMethodKey, workspaceId, workspaceIntegrationId, integrationAlias, endUserId })
  if ('response' in resolvedAuth) return resolvedAuth.response
  const { auth, workspaceId: resolvedWorkspaceId } = resolvedAuth
  const resolvedInput = await resolvePropertyInput(c, {
    integrationName,
    actionName,
    triggerName,
    workspaceId: resolvedWorkspaceId,
    integrationAlias: resolvedAuth.integrationAlias,
    input,
    partialIds,
  })
  if ('response' in resolvedInput) return resolvedInput.response
  const propertyInput = resolvedInput.input

  // Try loading the piece locally first
  let rawProps: Record<string, unknown> | null = null
  if (actionName) {
    const action = await getIntegrationAction(integrationName, actionName)
    if (action) rawProps = action.props
  } else if (triggerName) {
    const trigger = await getIntegrationTrigger(integrationName, triggerName)
    if (trigger) rawProps = trigger.props
  } else {
    return errorResponse(c, 400, 'actionName or triggerName required', 'VALIDATION_ERROR')
  }

  // If piece loaded locally, resolve property directly
  if (rawProps) {
    const prop = rawProps[propertyName] as Record<string, unknown> | undefined
    if (!prop) return errorResponse(c, 404, `Property not found: ${propertyName}`, 'NOT_FOUND')

    const propType = prop.type as string
    if (propType !== 'DROPDOWN' && propType !== 'MULTI_SELECT_DROPDOWN') {
      return errorResponse(c, 400, `Property ${propertyName} is type ${propType}, not DROPDOWN`, 'NOT_DROPDOWN')
    }

    const optionsFn = prop.options as ((context: unknown, extra: unknown) => Promise<unknown>) | undefined
    if (typeof optionsFn !== 'function') {
      return errorResponse(c, 400, `Property ${propertyName} has no options function`, 'NO_OPTIONS_FN')
    }

    try {
      // Pass auth.value (token data) not the full DecryptedConnection wrapper
      const authValue = auth?.value || null
      const result = await withIntegrationPropertySpan(c, {
        integrationName,
        actionName,
        triggerName,
        propertyName,
        workspaceId: resolvedWorkspaceId,
        kind: 'options',
        runtime: 'local',
      }, () => optionsFn({ auth: authValue, ...propertyInput }, { searchValue: searchValue || '' }))
      return c.json(result)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return errorResponse(c, 400, message, 'OPTIONS_FAILED')
    }
  }

  // Fallback: delegate to shard worker (piece not available locally, e.g. CF Workers)
  const { getNodeNativeUnavailableMessage, getShardBinding, isNodeNativeShardIntegration } = await import('../lib/shards/shard-router')
  const shardKey = getShardBinding(integrationName)
  if (!shardKey) {
    if (isNodeNativeShardIntegration(integrationName)) {
      return errorResponse(c, 400, getNodeNativeUnavailableMessage(integrationName), 'NATIVE_RUNTIME_REQUIRED')
    }
    return errorResponse(c, 404, `Action not found: ${integrationName}/${actionName || triggerName}`, 'NOT_FOUND')
  }
  const shardFetcher = config.shardBindings?.[shardKey]
  if (!shardFetcher) {
    return errorResponse(c, 404, `Shard binding '${shardKey}' not available`, 'SHARD_NOT_AVAILABLE')
  }

  // Scope auth for shard — use auth.value (token data), not the full DecryptedConnection
  const { scopeAuthForAction } = await import('../lib/actions/scope-auth')
  const scopedAuth = auth?.value ? scopeAuthForAction(auth.value as Record<string, unknown>) : null

  const { resolvePropertyViaShard } = await import('../lib/shards/shard-executor')
  const shardResult = await withIntegrationPropertySpan(c, {
    integrationName,
    actionName,
    triggerName,
    propertyName,
    workspaceId: resolvedWorkspaceId,
    kind: 'options',
    runtime: 'shard',
  }, () => resolvePropertyViaShard(runtime, shardFetcher, {
    integrationName,
    actionName,
    triggerName,
    propertyName,
    auth: scopedAuth,
    input: propertyInput,
    searchValue: searchValue || '',
    observability: c.get('observability'),
  }), result => result.success ? undefined : new Error(result.error))

  if (!shardResult.success) {
    return errorResponse(c, (shardResult.status || 400) as 400 | 404 | 500, shardResult.error, shardResult.code || 'OPTIONS_FAILED')
  }
  return c.json(shardResult.result)
})

route.post('/api/v1/integrations/:integrationName/properties/resolve', requireOrg, async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { config } = runtime
  const integrationName = requiredParam(c, 'integrationName')
  const body = await c.req.json()
  const parsed = propertyResolveSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const { actionName, triggerName, propertyName, connectionExternalId, authMethodKey, workspaceId, workspaceIntegrationId, integrationAlias, endUserId, input, partialIds } = parsed.data
  const resolvedAuth = await resolvePropertyAuth(c, { integrationName, connectionExternalId, authMethodKey, workspaceId, workspaceIntegrationId, integrationAlias, endUserId })
  if ('response' in resolvedAuth) return resolvedAuth.response
  const { auth, workspaceId: resolvedWorkspaceId } = resolvedAuth
  const resolvedInput = await resolvePropertyInput(c, {
    integrationName,
    actionName,
    triggerName,
    workspaceId: resolvedWorkspaceId,
    integrationAlias: resolvedAuth.integrationAlias,
    input,
    partialIds,
  })
  if ('response' in resolvedInput) return resolvedInput.response
  const propertyInput = resolvedInput.input

  // Try loading the piece locally first
  let rawProps: Record<string, unknown> | null = null
  if (actionName) {
    const action = await getIntegrationAction(integrationName, actionName)
    if (action) rawProps = action.props
  } else if (triggerName) {
    const trigger = await getIntegrationTrigger(integrationName, triggerName)
    if (trigger) rawProps = trigger.props
  } else {
    return errorResponse(c, 400, 'actionName or triggerName required', 'VALIDATION_ERROR')
  }

  // If piece loaded locally, resolve property directly
  if (rawProps) {
    const prop = rawProps[propertyName] as Record<string, unknown> | undefined
    if (!prop) return errorResponse(c, 404, `Property not found: ${propertyName}`, 'NOT_FOUND')

    if ((prop.type as string) !== 'DYNAMIC') {
      return errorResponse(c, 400, `Property ${propertyName} is type ${prop.type}, not DYNAMIC`, 'NOT_DYNAMIC')
    }

    const propsFn = prop.props as ((context: unknown) => Promise<unknown>) | undefined
    if (typeof propsFn !== 'function') {
      return errorResponse(c, 400, `Property ${propertyName} has no props function`, 'NO_PROPS_FN')
    }

    try {
      // Pass auth.value (token data) not the full DecryptedConnection wrapper
      const authValue = auth?.value || null
      const result = await withIntegrationPropertySpan(c, {
        integrationName,
        actionName,
        triggerName,
        propertyName,
        workspaceId: resolvedWorkspaceId,
        kind: 'dynamic',
        runtime: 'local',
      }, () => propsFn({ auth: authValue, ...propertyInput }))
      return c.json({ properties: serializeDynamicProperties(result) })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return errorResponse(c, 400, message, 'RESOLVE_FAILED')
    }
  }

  // Fallback: delegate to shard worker (piece not available locally, e.g. CF Workers)
  const { getNodeNativeUnavailableMessage: getNodeNativeUnavailableMessage2, getShardBinding: getShardBinding2, isNodeNativeShardIntegration: isNodeNativeShardIntegration2 } = await import('../lib/shards/shard-router')
  const shardKey = getShardBinding2(integrationName)
  if (!shardKey) {
    if (isNodeNativeShardIntegration2(integrationName)) {
      return errorResponse(c, 400, getNodeNativeUnavailableMessage2(integrationName), 'NATIVE_RUNTIME_REQUIRED')
    }
    return errorResponse(c, 404, `Action not found: ${integrationName}/${actionName || triggerName}`, 'NOT_FOUND')
  }
  const shardFetcher = config.shardBindings?.[shardKey]
  if (!shardFetcher) {
    return errorResponse(c, 404, `Shard binding '${shardKey}' not available`, 'SHARD_NOT_AVAILABLE')
  }

  // Scope auth for shard — use auth.value (token data), not the full DecryptedConnection
  const { scopeAuthForAction: scopeAuth2 } = await import('../lib/actions/scope-auth')
  const scopedAuth = auth?.value ? scopeAuth2(auth.value as Record<string, unknown>) : null

  const { resolveDynamicPropertyViaShard } = await import('../lib/shards/shard-executor')
  const shardResult = await withIntegrationPropertySpan(c, {
    integrationName,
    actionName,
    triggerName,
    propertyName,
    workspaceId: resolvedWorkspaceId,
    kind: 'dynamic',
    runtime: 'shard',
  }, () => resolveDynamicPropertyViaShard(runtime, shardFetcher, {
    integrationName,
    actionName,
    triggerName,
    propertyName,
    auth: scopedAuth,
    input: propertyInput,
    observability: c.get('observability'),
  }), result => result.success ? undefined : new Error(result.error))

  if (!shardResult.success) {
    return errorResponse(c, (shardResult.status || 400) as 400 | 404 | 500, shardResult.error, shardResult.code || 'RESOLVE_FAILED')
  }

  return c.json({ properties: serializeDynamicProperties(shardResult.result) })
})

route.get('/api/v1/integrations/oauth-status', requireOrg, async (c: AppContext) => {
  const scopeCheck = (await import('@weavz/core/auth')).requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const { oauthApps } = await import('@weavz/core/db')
  const { isNull } = await import('drizzle-orm')
  const { eq } = await import('drizzle-orm')

  const orgApps = await db
    .select({ integrationName: oauthApps.integrationName })
    .from(oauthApps)
    .where(eq(oauthApps.orgId, orgId))
  const platformApps = await db
    .select({ integrationName: oauthApps.integrationName })
    .from(oauthApps)
    .where(isNull(oauthApps.orgId))

  const configured = [...new Set([...orgApps, ...platformApps].map(a => a.integrationName))]
  return c.json({ configured })
})

export default route
