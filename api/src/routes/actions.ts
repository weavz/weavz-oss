import { Hono } from 'hono'
import { endUsers } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { logActivity } from '@weavz/core/observability'
import { incrementUsage, isBillingEnforced, releaseUsage, reserveActionUsageQuota, SandboxQuotaExceededError } from '@weavz/core/billing'
import { getIntegrationAction, getIntegrationMetadata } from '@weavz/core/integrations'
import {
  consumeMatchingApprovalReceipt,
  approvalAccessModeAllowsDashboard,
  approvalAccessModeAllowsHostedLinks,
  createApprovalInputHash,
  createApprovalInputPreview,
  createApprovalRequest,
  evaluateApprovalPolicies,
  findPendingApprovalRequest,
  loadCandidateApprovalPolicies,
  normalizeApprovalAccessMode,
} from '@weavz/core/approvals'
import { executeIntegrationAction, preflightAdvancedCodeStorage } from '../lib/actions/execute'
import { SandboxStorageUnavailableError } from '@weavz/core/sandbox'
import { applyActionInputDefaults } from '../lib/actions/defaults'
import { resolveSessionExecutionEndUser } from '../lib/end-users/execution'
import { getNodeNativeUnavailableMessage, getShardBinding, isNodeNativeShardIntegration } from '../lib/shards/shard-router'
import { executeViaShard } from '../lib/shards/shard-executor'
import { executeViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorActionSupported, shouldRouteActionViaNativeExecutor } from '../lib/native-executor/native-executor'
import {
  PartialNotFoundError,
  PartialScopeMismatchError,
  resolveDefaultPartials,
  resolveOperationPartials,
  mergePartialValues,
} from '../lib/partials/resolve'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { resolveWorkspaceIntegrationTarget, WorkspaceIntegrationTargetError, type WorkspaceIntegrationTarget } from '../lib/workspaces/integration-target'
import { executeActionSchema } from '../schemas/actions'
import { generateAuthErrorMessage, isRecoverableConnectionAuthError } from '../lib/mcp/auth-error'
import { resolveConnectionObserved, resolveWorkspaceIntegrationConnectionObserved } from '../lib/observability/connections'
import { recordOperationSpan } from '../lib/observability/spans'
import { deliverApprovalLifecycleWebhooks } from '../lib/approvals/webhook-delivery'
import { approvalUrlsForRequest } from '../lib/approvals/links'
import { approvalSourceForRequest, requestActivitySource } from '../lib/activity/source'
import { enqueueBillingLimitWarning } from '../lib/billing/limit-warnings'
import { redactError, redactSensitiveTokens, redactSensitiveValue } from '../lib/security/redact'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function browserRecoveryDetails(error: unknown): {
  message?: string
  responseCode: string
  details: Record<string, unknown>
} | null {
  if (!error || typeof error !== 'object') return null
  const record = error as Record<string, unknown>
  const recovery = record.recovery && typeof record.recovery === 'object'
    ? record.recovery as Record<string, unknown>
    : null
  const code = typeof record.code === 'string'
    ? record.code
    : (typeof recovery?.code === 'string' ? recovery.code : undefined)
  if (!code && !recovery) return null
  const responseCode = code === 'browser_control_required'
    ? 'BROWSER_CONTROL_REQUIRED'
    : 'BROWSER_RECOVERY_REQUIRED'
  const sanitizedRecovery = recovery ? redactSensitiveValue(recovery) : null
  return {
    message: typeof sanitizedRecovery?.message === 'string' ? sanitizedRecovery.message : undefined,
    responseCode,
    details: {
      code: code || responseCode.toLowerCase(),
      recoverable: typeof record.recoverable === 'boolean' ? record.recoverable : sanitizedRecovery?.recoverable ?? true,
      recommendedAction: typeof record.recommendedAction === 'string' ? record.recommendedAction : sanitizedRecovery?.recommendedAction,
      recovery: sanitizedRecovery,
    },
  }
}

async function approvalRequiredResponse(c: AppContext, request: {
  id: string
  policyId?: string | null
  status: string
  approvalAccessMode?: string | null
  approvalUrl: string | null
  approvalTokenExpiresAt?: Date | null
  expiresAt: Date
  idempotencyKey: string | null
}) {
  const urls = await approvalUrlsForRequest(c.get('runtime'), request)
  return c.json({
    success: false,
    status: 'approval_required',
    approval: {
      id: request.id,
      ...(request.policyId ? { policyId: request.policyId } : {}),
      status: request.status,
      approvalAccessMode: urls.approvalAccessMode,
      approvalUrl: urls.approvalUrl,
      ...(urls.hostedApprovalUrl ? { hostedApprovalUrl: urls.hostedApprovalUrl } : {}),
      ...(urls.dashboardUrl ? { dashboardUrl: urls.dashboardUrl } : {}),
      expiresAt: request.expiresAt.toISOString(),
      retry: {
        idempotencyKey: request.idempotencyKey,
      },
    },
  }, 202)
}

function approvalRequesterId(c: AppContext): string | null {
  const authContext = c.get('authContext')
  return c.get('userId') || authContext?.apiKeyId || authContext?.mcpServerId || null
}

route.post('/api/v1/actions/execute', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = executeActionSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const {
    integrationName,
    actionName,
    input: rawInput,
    connectionExternalId,
    authMethodKey,
    workspaceId,
    workspaceIntegrationId,
    endUserId,
    integrationAlias,
    partialIds,
    idempotencyKey: bodyIdempotencyKey,
  } = parsed.data
  const idempotencyKey = c.req.header('Idempotency-Key') || c.req.header('X-Idempotency-Key') || bodyIdempotencyKey
  const requestSource = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  const approvalSource = approvalSourceForRequest(requestSource)
  const isPlayground = approvalSource === 'playground'
  const suppliedRequestId = c.req.header('X-Request-ID')
  const observedRequestId = c.get('observability')?.requestId
  // Customer calls may opt in to activity correlation with an explicit UUID.
  // Do not persist arbitrary client-provided headers as activity metadata.
  const activityRequestId = isPlayground ? observedRequestId
    : suppliedRequestId === observedRequestId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(suppliedRequestId || '')
      ? observedRequestId : undefined
  const countPlayground = !!config.billingCountPlayground
  const billingEnabled = isBillingEnforced(config)
  let actionUsageReserved = false

  // Resolve endUserId string → end_users UUID
  let resolvedEndUserId: string | null = null
  if (endUserId) {
    const [eu] = await db.select().from(endUsers).where(
      and(eq(endUsers.orgId, orgId), eq(endUsers.workspaceId, workspaceId), eq(endUsers.externalId, endUserId))
    ).limit(1)
    if (!eu) return errorResponse(c, 404, 'End user not found in this workspace', 'END_USER_NOT_FOUND')
    resolvedEndUserId = eu.id
  }
  const executionIdentity = await resolveSessionExecutionEndUser(c, { workspaceId, endUserId: resolvedEndUserId })
  if (!executionIdentity.allowed) return executionIdentity.response
  resolvedEndUserId = executionIdentity.endUserId

  let auth = null
  let connectionError: string | null = null
  let matchedWorkspaceIntegration: WorkspaceIntegrationTarget | null = null

  try {
    matchedWorkspaceIntegration = await resolveWorkspaceIntegrationTarget(db, {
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

  if (matchedWorkspaceIntegration) {
    if (
      matchedWorkspaceIntegration.enabledActions &&
      Array.isArray(matchedWorkspaceIntegration.enabledActions) &&
      !(matchedWorkspaceIntegration.enabledActions as string[]).includes(actionName)
    ) {
      return errorResponse(c, 403, `Action '${actionName}' is not allowed for this workspace integration`, 'ACTION_NOT_ALLOWED')
    }

    try {
      auth = await resolveWorkspaceIntegrationConnectionObserved(runtime, matchedWorkspaceIntegration, {
        orgId,
        workspaceId,
        endUserId: resolvedEndUserId,
        connectionExternalId,
        workspaceIntegrationId: matchedWorkspaceIntegration.id,
      }, c.get('observability'), c.get('logger'))
    } catch (err) {
      connectionError = err instanceof Error ? err.message : String(err)
    }
  }

  if (!auth && !connectionError) {
    try {
      auth = await resolveConnectionObserved(runtime, {
        integrationName,
        externalId: connectionExternalId,
        authMethodKey,
        orgId,
        workspaceId,
        endUserId: resolvedEndUserId,
      }, c.get('observability'), c.get('logger'))
    } catch (err) {
      connectionError = err instanceof Error ? err.message : String(err)
    }
  }

  const actionForAuth = await getIntegrationAction(integrationName, actionName)
  const metadataForAuth = actionForAuth?.requireAuth ? await getIntegrationMetadata(integrationName) : null
  const hasIntegrationAuth = !!metadataForAuth?.auth && metadataForAuth.auth.type !== 'NONE'
  if (!auth && actionForAuth?.requireAuth && hasIntegrationAuth) {
    // Include portal URL if end user is resolved.
    if (resolvedEndUserId) {
      const authMsg = await generateAuthErrorMessage(
        db,
        config.publicUrl,
        config.encryptionKey,
        { orgId, endUserId: resolvedEndUserId, workspaceId } as any,
        matchedWorkspaceIntegration
          ? {
              integrationName,
              integrationDisplayName: metadataForAuth?.displayName || matchedWorkspaceIntegration.alias || integrationName,
              workspaceIntegrationId: matchedWorkspaceIntegration.id,
              integrationAlias: matchedWorkspaceIntegration.alias,
            }
          : integrationName,
      )
      if (authMsg) {
        return errorResponse(c, 400, authMsg, 'CONNECTION_REQUIRED')
      }
    }
    return errorResponse(c, 400, `Connection required${connectionError ? `: ${connectionError}` : ''}`, 'CONNECTION_REQUIRED')
  }

  const targetIntegrationAlias = matchedWorkspaceIntegration?.alias || integrationAlias || null
  let resolvedPartials: import('@weavz/core/db').InputPartial[] = []
  if (partialIds !== undefined) {
    try {
      resolvedPartials = await resolveOperationPartials(db, orgId, workspaceId, partialIds, integrationName, 'action', actionName, targetIntegrationAlias)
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
    resolvedPartials = await resolveDefaultPartials(db, workspaceId, integrationName, 'action', actionName, targetIntegrationAlias)
  }
  const partialInput = mergePartialValues({}, resolvedPartials, rawInput)
  const actionMetadata = (await getIntegrationMetadata(integrationName))?.actions[actionName]
  const input = applyActionInputDefaults(actionMetadata, partialInput)
  const enforcedKeys = [...new Set(resolvedPartials.flatMap(partial => stringArray(partial.enforcedKeys)))]
  const resolvedPartialIds = resolvedPartials.map(partial => partial.id)
  const useNativeExecutor = isNodeNativeShardIntegration(integrationName)
    || shouldRouteActionViaNativeExecutor(integrationName, actionName, input)
  const nativeExecutor = useNativeExecutor ? getNativeExecutorBinding(runtime) : null
  if (nativeExecutor && !isNativeExecutorActionSupported(integrationName, actionName)) {
    const metadata = await getIntegrationMetadata(integrationName)
    if (metadata && !metadata.actions[actionName]) {
      return errorResponse(c, 404, `Action not found: ${integrationName}/${actionName}`, 'ACTION_NOT_FOUND')
    }
    return errorResponse(c, 400, `Native executor does not support ${integrationName}/${actionName} yet`, 'NATIVE_ACTION_UNSUPPORTED')
  }

  const authContext = c.get('authContext')
  const approvalContext = {
    orgId,
    workspaceId,
    endUserId: resolvedEndUserId,
    source: approvalSource,
    workspaceIntegrationId: matchedWorkspaceIntegration?.id || null,
    integrationName,
    integrationAlias: matchedWorkspaceIntegration?.alias || integrationAlias || null,
    actionName,
    connectionStrategy: matchedWorkspaceIntegration?.connectionStrategy || null,
    connectionScopeSummary: matchedWorkspaceIntegration?.connectionStrategy || null,
    partialIds: resolvedPartialIds,
    enforcedKeys,
    input,
    idempotencyKey,
    requestedByType: authContext?.authMethod,
    requestedById: approvalRequesterId(c),
  }
  const candidatePolicies = await loadCandidateApprovalPolicies(db, approvalContext)
  const approvalEvaluation = evaluateApprovalPolicies(candidatePolicies, approvalContext)

  if (approvalEvaluation.decision === 'block') {
    return errorResponse(c, 403, 'Action blocked by approval policy', 'APPROVAL_POLICY_BLOCKED', {
      policyId: approvalEvaluation.matchedPolicy?.id,
      policyName: approvalEvaluation.matchedPolicy?.name,
      reasons: approvalEvaluation.reasons,
    })
  }

  if (approvalEvaluation.decision === 'require_approval' && approvalEvaluation.matchedPolicy) {
    const approvalAccessMode = normalizeApprovalAccessMode(approvalEvaluation.matchedPolicy.approvalAccessMode)
    const inputHash = await createApprovalInputHash(approvalContext)
    const consumedReceipt = await consumeMatchingApprovalReceipt(db, approvalContext, { inputHash })
    if (consumedReceipt) {
      const logPromise = logActivity(db, {
        orgId,
        type: 'approval.consumed',
        integrationName,
        actionName,
        resourceId: consumedReceipt.approvalRequestId,
        status: 'success',
        userId: c.get('userId'),
        workspaceId,
        metadata: {
          approvalReceiptId: consumedReceipt.id,
          integrationAlias: approvalContext.integrationAlias,
          source: approvalContext.source,
          requestedFrom: requestSource,
        },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
    } else {
      const pendingRequest = await findPendingApprovalRequest(db, approvalContext, { inputHash })
      if (pendingRequest) return approvalRequiredResponse(c, pendingRequest)

      const preview = createApprovalInputPreview(input, { enforcedKeys })
      const approvalRequest = await createApprovalRequest(db, approvalContext, approvalEvaluation.matchedPolicy, {
        approvalBaseUrl: approvalAccessModeAllowsDashboard(approvalAccessMode)
          ? config.dashboardUrl || config.publicUrl
          : undefined,
        hostedApprovalEnabled: !!config.publicUrl && approvalAccessModeAllowsHostedLinks(approvalAccessMode),
        inputHash,
        preview,
        riskReasons: approvalEvaluation.reasons,
      })
      recordOperationSpan({
        runtime,
        context: c.get('observability'),
        logger: c.get('logger'),
        name: 'weavz.approval.request',
        startedAt: Date.now(),
        attributes: {
          'org.id': orgId,
          'workspace.id': workspaceId,
          'approval.id': approvalRequest.id,
          'approval.policy_id': approvalEvaluation.matchedPolicy.id,
          'approval.source': approvalContext.source,
          'integration.name': integrationName,
          'integration.alias': approvalContext.integrationAlias,
          'action.name': actionName,
          'auth.method': c.get('authContext')?.authMethod,
        },
        alwaysExport: true,
      })
      const urls = await approvalUrlsForRequest(runtime, approvalRequest)
      const webhookPromise = deliverApprovalLifecycleWebhooks(runtime, approvalRequest, 'approval.requested', {
        hostedApprovalUrl: urls.hostedApprovalUrl || undefined,
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(webhookPromise)
      else webhookPromise.catch((error) => console.error('[Approvals] Failed to deliver approval.requested webhooks:', error))
      const logPromise = logActivity(db, {
        orgId,
        type: 'approval.requested',
        integrationName,
        actionName,
        resourceId: approvalRequest.id,
        status: 'success',
        userId: c.get('userId'),
        workspaceId,
        metadata: {
          policyId: approvalEvaluation.matchedPolicy.id,
          policyName: approvalEvaluation.matchedPolicy.name,
          integrationAlias: approvalContext.integrationAlias,
          source: approvalContext.source,
          requestedFrom: requestSource,
          reasons: approvalEvaluation.reasons,
        },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
      return approvalRequiredResponse(c, approvalRequest)
    }
  }

  let storagePreflightComplete = false
  if (integrationName === 'advanced-code') {
    try {
      await preflightAdvancedCodeStorage(runtime, {
        integrationName, orgId, workspaceId, endUserId: resolvedEndUserId || undefined,
        workspaceIntegrationId: matchedWorkspaceIntegration?.id,
        workspaceIntegrationSettings: matchedWorkspaceIntegration?.settings,
        observability: c.get('observability'),
      })
      storagePreflightComplete = true
    } catch (error) {
      if (error instanceof SandboxStorageUnavailableError) return errorResponse(c, 503, error.message, 'SANDBOX_STORAGE_UNAVAILABLE')
      return errorResponse(c, 400, error instanceof Error ? error.message : 'Invalid sandbox storage settings', 'INVALID_INPUT')
    }
  }

  if (billingEnabled && (!isPlayground || countPlayground)) {
    const usageQuota = await reserveActionUsageQuota(db, cache, orgId, 1, { billingEnabled })
    actionUsageReserved = usageQuota.reserved
    enqueueBillingLimitWarning(runtime, {
      orgId,
      metric: 'actions',
      metricLabel: 'Monthly actions',
      current: usageQuota.current,
      limit: usageQuota.limit,
      planName: usageQuota.plan,
    })
    if (!usageQuota.allowed) {
      return errorResponse(c, 403, `Monthly action limit reached (${usageQuota.current}/${usageQuota.limit} on ${usageQuota.plan} plan)`, 'QUOTA_EXCEEDED', usageQuota)
    }
  }

  const startTime = Date.now()
  let executionRuntime: 'local' | 'shard' | 'native' = 'local'
  try {
    let result
    // Try local execution first for normal integrations. Native-lane integrations
    // go straight to the sidecar when it is configured.
    const localAction = nativeExecutor ? null : await getIntegrationAction(integrationName, actionName)

    if (nativeExecutor) {
      const metadata = await getIntegrationMetadata(integrationName)
      if (metadata && !metadata.actions[actionName]) {
        return errorResponse(c, 404, `Action not found: ${integrationName}/${actionName}`, 'ACTION_NOT_FOUND')
      }

      result = await executeViaNativeExecutor(runtime, nativeExecutor, {
        integrationName, actionName, input, auth, orgId, workspaceId,
        endUserId: resolvedEndUserId || undefined,
        observability: c.get('observability'),
      })
      executionRuntime = 'native'
    } else if (localAction) {
      result = await executeIntegrationAction(runtime, {
        integrationName, actionName, input, auth, orgId, workspaceId,
        workspaceIntegrationId: matchedWorkspaceIntegration?.id || null,
        integrationAlias: targetIntegrationAlias,
        workspaceIntegrationSettings: matchedWorkspaceIntegration?.settings,
        endUserId: resolvedEndUserId || undefined,
        observability: c.get('observability'),
        billingExemptPlayground: c.get('authContext')?.authMethod === 'session' && isPlayground && !countPlayground,
        storagePreflightComplete,
      })
      executionRuntime = 'local'
    } else {
      // Try shard execution (npm packages via service bindings)
      const shardKey = getShardBinding(integrationName)
      if (!shardKey) {
        const metadata = await getIntegrationMetadata(integrationName)
        if (metadata && !metadata.actions[actionName]) {
          return errorResponse(c, 404, `Action not found: ${integrationName}/${actionName}`, 'ACTION_NOT_FOUND')
        }
        if (isNodeNativeShardIntegration(integrationName)) {
          return errorResponse(c, 400, getNodeNativeUnavailableMessage(integrationName), 'NATIVE_RUNTIME_REQUIRED')
        }
        return errorResponse(c, 400, `Integration '${integrationName}' is not available for execution`, 'INTEGRATION_UNAVAILABLE')
      }

      const shardFetcher = config.shardBindings?.[shardKey]
      if (!shardFetcher) {
        return errorResponse(c, 503, `Shard worker '${shardKey}' is unavailable`, 'SHARD_UNAVAILABLE')
      }

      result = await executeViaShard(runtime, shardFetcher, {
        integrationName, actionName, input, auth, orgId, workspaceId,
        endUserId: resolvedEndUserId || undefined,
        observability: c.get('observability'),
      })
      executionRuntime = 'shard'
    }

    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.action.execute',
      startedAt: startTime,
      attributes: {
        'org.id': orgId,
        'workspace.id': workspaceId,
        'end_user.id': resolvedEndUserId,
        'integration.name': integrationName,
        'integration.alias': approvalContext.integrationAlias,
        'action.name': actionName,
        'execution.runtime': executionRuntime,
        'auth.method': c.get('authContext')?.authMethod,
      },
      alwaysExport: true,
    })

    const logPromise1 = logActivity(db, {
      orgId, type: 'action.executed', integrationName, actionName, status: 'success',
      duration: Date.now() - startTime, userId: c.get('userId'), workspaceId,
      metadata: {
        source: requestSource,
        approvalSource,
        ...(activityRequestId ? { requestId: activityRequestId } : {}),
        integrationAlias: approvalContext.integrationAlias,
        executionRuntime,
        workspaceIntegrationId: matchedWorkspaceIntegration?.id || null,
        endUserId: resolvedEndUserId,
        partialIds: resolvedPartialIds,
        enforcedKeys,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise1)
    if (!isPlayground || countPlayground) {
      if (actionUsageReserved) return c.json(result)

      const usagePromise = incrementUsage(db, orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to increment action executions:', err)
      })

      // Ensure usage tracking completes in CF Workers
      if (runtime.executionCtx?.waitUntil) {
        runtime.executionCtx.waitUntil(usagePromise)
      }
    }
    return c.json(result)
  } catch (error: unknown) {
    if (actionUsageReserved) {
      await releaseUsage(db, orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to release reserved action execution:', err)
      })
    }
    if (error instanceof SandboxQuotaExceededError) return errorResponse(c, 403, error.message, 'QUOTA_EXCEEDED', { metric: 'sandboxSeconds', current: error.current, limit: error.limit, plan: error.plan })
    if (error instanceof SandboxStorageUnavailableError) return errorResponse(c, 503, error.message, 'SANDBOX_STORAGE_UNAVAILABLE')
    const recovery = browserRecoveryDetails(error)
    const rawMessage = recovery?.message || (error instanceof Error ? error.message : String(error))
    const message = redactSensitiveTokens(rawMessage)
    const safeError = redactError(error)
    recordOperationSpan({
      runtime,
      context: c.get('observability'),
      logger: c.get('logger'),
      name: 'weavz.action.execute',
      startedAt: startTime,
      attributes: {
        'org.id': orgId,
        'workspace.id': workspaceId,
        'end_user.id': resolvedEndUserId,
        'integration.name': integrationName,
        'integration.alias': approvalContext.integrationAlias,
        'action.name': actionName,
        'execution.runtime': executionRuntime,
        'auth.method': c.get('authContext')?.authMethod,
      },
      error: safeError,
      alwaysExport: true,
    })
    const logPromise2 = logActivity(db, {
      orgId, type: 'action.executed', integrationName, actionName, status: 'error',
      duration: Date.now() - startTime, userId: c.get('userId'), workspaceId,
      metadata: {
        source: requestSource,
        approvalSource,
        ...(activityRequestId ? { requestId: activityRequestId } : {}),
        integrationAlias: approvalContext.integrationAlias,
        executionRuntime,
        workspaceIntegrationId: matchedWorkspaceIntegration?.id || null,
        endUserId: resolvedEndUserId,
        partialIds: resolvedPartialIds,
        enforcedKeys,
        error: message,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise2)
    if (resolvedEndUserId && isRecoverableConnectionAuthError(message)) {
      const metadata = await getIntegrationMetadata(integrationName)
      const authMsg = await generateAuthErrorMessage(
        db,
        config.publicUrl,
        config.encryptionKey,
        { orgId, endUserId: resolvedEndUserId, workspaceId } as any,
        matchedWorkspaceIntegration
          ? {
              integrationName,
              integrationDisplayName: metadata?.displayName || matchedWorkspaceIntegration.alias || integrationName,
              workspaceIntegrationId: matchedWorkspaceIntegration.id,
              integrationAlias: matchedWorkspaceIntegration.alias,
            }
          : integrationName,
      )
      if (authMsg) return errorResponse(c, 400, authMsg, 'CONNECTION_REQUIRED')
    }
    if (recovery) return errorResponse(c, 400, message, recovery.responseCode, recovery.details)
    return errorResponse(c, 400, message, 'ACTION_FAILED')
  }
})

export default route
