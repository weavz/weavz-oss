import type { Runtime } from '@weavz/core/providers'
import type { DecryptedConnection } from '@weavz/core/connections'
import type { ExecuteActionParams, ExecuteActionResult } from '../actions/execute'
import { scopeAuthForAction } from '../actions/scope-auth'
import { registerShardCallback, removeShardCallback } from './callback-registry'
import { getShardBinding } from './shard-router'
import { outboundHeadersWithObservability } from '../observability/propagation'
import type { ObservabilityContext } from '@weavz/core/observability'
import { recordOperationSpan } from '../observability/spans'

// ============================================================================
// TRIGGER EXECUTION VIA SHARD — Request/Response types
// ============================================================================

export interface ShardTriggerRequest {
  integrationName: string
  triggerName: string
  hookType: 'run' | 'onEnable' | 'onDisable' | 'onHandshake' | 'onRenew' | 'test'
  auth: Record<string, unknown> | null
  propsValue: Record<string, unknown>
  payload: { body: unknown; headers: Record<string, string>; queryParams: Record<string, string>; rawBody?: string }
  webhookUrl: string
  publicUrl: string
  orgId: string
  flowId: string
  storeEntries: Record<string, unknown>
  callbackUrl: string
  callbackToken: string
}

export interface ShardTriggerResponse {
  success: boolean
  items?: unknown[]
  handshakeResult?: { status: number; body?: unknown }
  storeMutations: { puts: { key: string; value: unknown }[]; deletes: string[] }
  createListeners?: { events: string[]; identifierValue: string }
  schedule?: { cronExpression: string; timezone?: string }
  error?: string
  duration: number
}

// ============================================================================
// APP_WEBHOOK EVENT PROCESSING VIA SHARD — Request/Response types
// ============================================================================

export interface ShardEventRequest {
  integrationName: string
  payload: { headers: Record<string, string>; body: unknown; rawBody?: string; method: string; queryParams: Record<string, string> }
  webhookSecret: string
  appWebhookUrl: string
  publicUrl: string
}

export interface ShardEventResponse {
  success: boolean
  hasEvents: boolean
  verified: boolean
  event?: string
  identifierValue?: string
  reply?: { status: number; headers: Record<string, string>; body: unknown }
  error?: string
}

// ============================================================================
// PROPERTY RESOLUTION VIA SHARD
// ============================================================================

export interface ShardPropertyRequest {
  integrationName: string
  actionName?: string
  triggerName?: string
  propertyName: string
  auth: Record<string, unknown> | null
  input: Record<string, unknown>
  searchValue?: string
  observability?: ObservabilityContext
}

type ShardPropertyFailure = { success: false; error: string; status?: number; code?: string }

/** Shard call timeout (55s — CF Workers paid plan has no strict wall clock limit). */
const SHARD_TIMEOUT_MS = 55_000

function withoutObservability<T extends { observability?: ObservabilityContext }>(params: T): Omit<T, 'observability'> {
  const { observability: _observability, ...body } = params
  return body
}

function safeShardError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('timed out')) return new Error(message)
  if (message.includes('unavailable')) return new Error(message)
  return new Error('Shard execution failed')
}

function recordShardSpan(
  runtime: Runtime,
  context: ObservabilityContext | undefined,
  startedAt: number,
  attrs: Record<string, unknown>,
  error?: unknown,
): void {
  const integrationName = typeof attrs['integration.name'] === 'string' ? attrs['integration.name'] : undefined
  const shardBinding = integrationName ? getShardBinding(integrationName) : null
  recordOperationSpan({
    runtime,
    context,
    name: 'weavz.shard.execute',
    startedAt,
    attributes: {
      'remote.worker.name': shardBinding ? shardBinding.toLowerCase().replace(/_/g, '-') : 'shard',
      'shard.name': shardBinding,
      ...attrs,
    },
    error: error ? safeShardError(error) : undefined,
    alwaysExport: true,
  })
}

export function getShardAuthorizationHeader(runtime: Runtime): string {
  const secret = runtime.config.shardAuthSecret
  if (!secret) {
    throw new Error('SHARD_AUTH_SECRET is required for shard execution')
  }
  return `Bearer ${secret}`
}

/**
 * Resolve property options (DROPDOWN) via a shard worker.
 * Used when the integration piece isn't loaded locally (CF Workers).
 */
export async function resolvePropertyViaShard(
  runtime: Runtime,
  shardFetcher: { fetch: (request: Request) => Promise<Response> },
  params: ShardPropertyRequest,
): Promise<{ success: true; result: unknown } | ShardPropertyFailure> {
  let res: Response
  const startedAt = Date.now()
  const attrs = {
    'shard.operation': 'property_options',
    'integration.name': params.integrationName,
    'action.name': params.actionName,
    'trigger.name': params.triggerName,
    'property.name': params.propertyName,
  }
  try {
    const authorization = getShardAuthorizationHeader(runtime)
    res = await Promise.race([
      shardFetcher.fetch(
        new Request('http://internal/properties/options', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(withoutObservability(params)),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Shard call timed out after ${SHARD_TIMEOUT_MS}ms`)), SHARD_TIMEOUT_MS),
      ),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    recordShardSpan(runtime, params.observability, startedAt, attrs, err)
    return { success: false, error: message, status: 504 }
  }

  const body = (await res.json()) as { success: boolean; result?: unknown; error?: string; code?: string }
  if (!body.success) {
    recordShardSpan(runtime, params.observability, startedAt, {
      ...attrs,
      'http.status_code': res.status,
    }, new Error(body.error || 'Shard property resolution failed'))
    return { success: false, error: body.error || 'Shard property resolution failed', status: res.status, code: body.code }
  }
  recordShardSpan(runtime, params.observability, startedAt, {
    ...attrs,
    'http.status_code': res.status,
  })
  return { success: true, result: body.result }
}

/**
 * Resolve dynamic properties (DYNAMIC type) via a shard worker.
 */
export async function resolveDynamicPropertyViaShard(
  runtime: Runtime,
  shardFetcher: { fetch: (request: Request) => Promise<Response> },
  params: Omit<ShardPropertyRequest, 'searchValue'>,
): Promise<{ success: true; result: unknown } | ShardPropertyFailure> {
  let res: Response
  const startedAt = Date.now()
  const attrs = {
    'shard.operation': 'property_resolve',
    'integration.name': params.integrationName,
    'action.name': params.actionName,
    'trigger.name': params.triggerName,
    'property.name': params.propertyName,
  }
  try {
    const authorization = getShardAuthorizationHeader(runtime)
    res = await Promise.race([
      shardFetcher.fetch(
        new Request('http://internal/properties/resolve', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(withoutObservability(params)),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Shard call timed out after ${SHARD_TIMEOUT_MS}ms`)), SHARD_TIMEOUT_MS),
      ),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    recordShardSpan(runtime, params.observability, startedAt, attrs, err)
    return { success: false, error: message, status: 504 }
  }

  const body = (await res.json()) as { success: boolean; result?: unknown; error?: string; code?: string }
  if (!body.success) {
    recordShardSpan(runtime, params.observability, startedAt, {
      ...attrs,
      'http.status_code': res.status,
    }, new Error(body.error || 'Shard dynamic property resolution failed'))
    return { success: false, error: body.error || 'Shard dynamic property resolution failed', status: res.status, code: body.code }
  }
  recordShardSpan(runtime, params.observability, startedAt, {
    ...attrs,
    'http.status_code': res.status,
  })
  return { success: true, result: body.result }
}

/**
 * Execute an integration action via a shard worker (CF service binding).
 *
 * The shard worker receives scoped auth (access_token only for OAuth2)
 * and has no database access. If the token expires, the shard calls back
 * to the execution worker for a refresh.
 */
export async function executeViaShard(
  runtime: Runtime,
  shardFetcher: { fetch: (request: Request) => Promise<Response> },
  params: ExecuteActionParams
): Promise<ExecuteActionResult> {
  const startedAt = Date.now()
  const authorization = getShardAuthorizationHeader(runtime)

  // 1. Scope auth — only pass access_token for OAuth2
  const scopedAuth = params.auth
    ? scopeAuthForAction(params.auth.value as Record<string, unknown>)
    : null

  // 2. Register callback for potential token refresh
  const callbackToken = registerShardCallback({
    runtime,
    auth: params.auth,
    orgId: params.orgId,
    workspaceId: params.workspaceId || null,
    endUserId: params.endUserId || null,
    integrationName: params.integrationName,
    createdAt: Date.now(),
  })

  // Persist token in shared cache for cross-isolate resilience (same pattern as sandbox callback)
  if (runtime.cache) {
    await runtime.cache.set(
      `shard-cb:${callbackToken}`,
      JSON.stringify({
        connectionId: params.auth?.id || null,
        orgId: params.orgId,
        workspaceId: params.workspaceId || null,
        endUserId: params.endUserId || null,
        integrationName: params.integrationName,
      }),
      300,
    ).catch(() => {})
  }

  const callbackUrl = `${runtime.config.publicUrl}/api/internal/shard/callback`

  try {
    // 3. Send to shard via service binding (same-colo, <1ms latency)
    const res = await shardFetcher.fetch(
      new Request('http://internal/execute', {
        method: 'POST',
        headers: outboundHeadersWithObservability({
          'Content-Type': 'application/json',
          Authorization: authorization,
        }, params.observability),
        body: JSON.stringify({
          integrationName: params.integrationName,
          actionName: params.actionName,
          input: params.input,
          auth: scopedAuth,
          orgId: params.orgId,
          workspaceId: params.workspaceId,
          callbackUrl,
          callbackToken,
        }),
      }),
    )

    const result = (await res.json()) as {
      success: boolean
      output?: unknown
      error?: string
      duration: number
    }

    if (!result.success) {
      throw Object.assign(
        new Error(result.error || 'Shard execution failed'),
        { duration: result.duration },
      )
    }

    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'action',
      'integration.name': params.integrationName,
      'action.name': params.actionName,
      'org.id': params.orgId,
      'workspace.id': params.workspaceId,
      'end_user.id': params.endUserId,
      'shard.duration_ms': result.duration,
      'http.status_code': res.status,
    })
    return { success: true, output: result.output, duration: result.duration }
  } catch (error) {
    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'action',
      'integration.name': params.integrationName,
      'action.name': params.actionName,
      'org.id': params.orgId,
      'workspace.id': params.workspaceId,
      'end_user.id': params.endUserId,
    }, error)
    throw error
  } finally {
    removeShardCallback(callbackToken)
    runtime.cache?.delete(`shard-cb:${callbackToken}`).catch(() => {})
  }
}

// ============================================================================
// TRIGGER EXECUTION VIA SHARD
// ============================================================================

export interface ExecuteTriggerViaShardParams {
  integrationName: string
  triggerName: string
  hookType: ShardTriggerRequest['hookType']
  auth: DecryptedConnection | null
  propsValue: Record<string, unknown>
  payload: ShardTriggerRequest['payload']
  webhookUrl: string
  orgId: string
  flowId: string
  storeEntries: Record<string, unknown>
  observability?: ObservabilityContext
}

/**
 * Execute an integration trigger via a shard worker (CF service binding).
 *
 * Follows the same pattern as executeViaShard(): scoped auth, callback
 * registration, timeout, and cleanup. The shard returns store mutations
 * (puts/deletes) instead of writing directly to the DB.
 */
export async function executeTriggerViaShard(
  runtime: Runtime,
  shardFetcher: { fetch: (request: Request) => Promise<Response> },
  params: ExecuteTriggerViaShardParams,
): Promise<ShardTriggerResponse> {
  const startedAt = Date.now()
  const authorization = getShardAuthorizationHeader(runtime)

  // 1. Scope auth — only pass access_token for OAuth2
  const scopedAuth = params.auth
    ? scopeAuthForAction(params.auth.value as Record<string, unknown>)
    : null

  // 2. Register callback for potential token refresh
  const callbackToken = registerShardCallback({
    runtime,
    auth: params.auth,
    orgId: params.orgId,
    workspaceId: params.auth?.workspaceId || null,
    endUserId: params.auth?.endUserId || null,
    integrationName: params.integrationName,
    createdAt: Date.now(),
  })

  if (runtime.cache) {
    await runtime.cache.set(
      `shard-cb:${callbackToken}`,
      JSON.stringify({
        connectionId: params.auth?.id || null,
        orgId: params.orgId,
        workspaceId: params.auth?.workspaceId || null,
        endUserId: params.auth?.endUserId || null,
        integrationName: params.integrationName,
      }),
      300,
    ).catch(() => {})
  }

  const callbackUrl = `${runtime.config.publicUrl}/api/internal/shard/callback`

  try {
    const request: ShardTriggerRequest = {
      integrationName: params.integrationName,
      triggerName: params.triggerName,
      hookType: params.hookType,
      auth: scopedAuth,
      propsValue: params.propsValue,
      payload: params.payload,
      webhookUrl: params.webhookUrl,
      publicUrl: runtime.config.publicUrl,
      orgId: params.orgId,
      flowId: params.flowId,
      storeEntries: params.storeEntries,
      callbackUrl,
      callbackToken,
    }

    const res = await Promise.race([
      shardFetcher.fetch(
        new Request('http://internal/trigger', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(request),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Shard trigger call timed out after ${SHARD_TIMEOUT_MS}ms`)), SHARD_TIMEOUT_MS),
      ),
    ])

    const result = (await res.json()) as ShardTriggerResponse

    if (!result.success) {
      throw Object.assign(
        new Error(result.error || 'Shard trigger execution failed'),
        { duration: result.duration },
      )
    }

    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'trigger',
      'integration.name': params.integrationName,
      'trigger.name': params.triggerName,
      'trigger.hook_type': params.hookType,
      'hook.type': params.hookType,
      'org.id': params.orgId,
      'shard.duration_ms': result.duration,
      'http.status_code': res.status,
    })
    return result
  } catch (error) {
    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'trigger',
      'integration.name': params.integrationName,
      'trigger.name': params.triggerName,
      'trigger.hook_type': params.hookType,
      'hook.type': params.hookType,
      'org.id': params.orgId,
    }, error)
    throw error
  } finally {
    removeShardCallback(callbackToken)
    runtime.cache?.delete(`shard-cb:${callbackToken}`).catch(() => {})
  }
}

// ============================================================================
// APP_WEBHOOK EVENT PROCESSING VIA SHARD
// ============================================================================

/**
 * Process an APP_WEBHOOK event via a shard worker.
 *
 * Simpler than trigger execution — no auth scoping or callback needed.
 * The shard runs the integration's event processor to verify and parse
 * the incoming webhook payload.
 */
export async function processEventViaShard(
  runtime: Runtime,
  shardFetcher: { fetch: (request: Request) => Promise<Response> },
  params: ShardEventRequest & { observability?: ObservabilityContext },
): Promise<ShardEventResponse> {
  const authorization = getShardAuthorizationHeader(runtime)
  const startedAt = Date.now()

  let res: Response
  try {
    res = await Promise.race([
      shardFetcher.fetch(
        new Request('http://internal/event/process', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(withoutObservability(params)),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Shard event processing timed out after ${SHARD_TIMEOUT_MS}ms`)), SHARD_TIMEOUT_MS),
      ),
    ])
  } catch (error) {
    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'event',
      'integration.name': params.integrationName,
    }, error)
    throw error
  }

  const result = (await res.json()) as ShardEventResponse

  if (!result.success) {
    recordShardSpan(runtime, params.observability, startedAt, {
      'shard.operation': 'event',
      'integration.name': params.integrationName,
      'http.status_code': res.status,
    }, new Error(result.error || 'Shard event processing failed'))
    throw new Error(result.error || 'Shard event processing failed')
  }

  recordShardSpan(runtime, params.observability, startedAt, {
    'shard.operation': 'event',
    'integration.name': params.integrationName,
    'http.status_code': res.status,
  })
  return result
}
