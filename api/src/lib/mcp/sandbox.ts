import { executeIntegrationAction } from '../actions/execute'
import { getIntegrationAction } from '@weavz/core/integrations'
import { getIntegrationMetadata, type SerializedIntegrationProperty } from '@weavz/core/integrations'
import { getNodeNativeUnavailableMessage, getShardBinding, isNodeNativeShardIntegration } from '../shards/shard-router'
import { executeViaShard } from '../shards/shard-executor'
import { executeViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorActionSupported, shouldRouteActionViaNativeExecutor } from '../native-executor/native-executor'
import { scopeResolvedAuthForAction } from '../actions/scope-auth'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { McpServer, McpServerTool } from '@weavz/core/db'
import { connections, workspaceIntegrations } from '@weavz/core/db'
import { and, eq } from 'drizzle-orm'
import type { QuickJSContext, QuickJSRuntime, QuickJSHandle } from 'quickjs-emscripten-core'
import { getQuickJSModule } from '@weavz/core/engine'
import { resolveMcpToolInput, resolveMcpToolInputContext } from './tool-input'
import { evaluateMcpActionApproval } from './approval-gate'
import { assertNoCodeNamespaceCollisions, codeSafeName } from './code-names'
import { validateMcpToolInput } from './input-validation'
import { incrementUsage, isBillingEnforced, releaseUsage, reserveActionUsageQuota } from '@weavz/core/billing'
import type { ObservabilityContext } from '@weavz/core/observability'
import { resolveConnectionObserved, resolveWorkspaceIntegrationConnectionObserved } from '../observability/connections'
import type { CodeRunActionGrant, CodeRunApprovalInput } from './code-approval-plan'
import { generateAuthErrorMessage, isRecoverableConnectionAuthError } from './auth-error'
import { captureLastExpressionReturn } from './code-output'
import { buildCodeModeSchemaProbe, resolveCodeModeProbeTool, validateCodeModeInputProbe } from './schema-probe'
import { CODE_MODE_SANDBOX_TIMEOUT_MS } from './settings'
import { enqueueBillingLimitWarning } from '../billing/limit-warnings'

// ============================================================================
// TYPES
// ============================================================================

export interface ActionTrace {
  integration: string
  integrationAlias?: string
  action: string
  duration: number
  success: boolean
  error?: string
}

export interface SandboxResult {
  success: boolean
  output: unknown
  logs: string[]
  actionsExecuted: ActionTrace[]
  duration: number
  sandboxDurationMs?: number
  sandboxTimings?: Record<string, number | undefined> & {
    materializeMs?: number
    writeFileMs?: number
    execMs?: number
    parseMs?: number
    totalMs?: number
  }
  sandboxPool?: {
    pooled: boolean
    slot?: number
    readyTtlSeconds?: number
  }
  error?: string
}

export interface CodeApprovalOptions {
  source?: string
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  approvedPolicyIds?: string[]
  approvedCodeRunActionGrants?: CodeRunActionGrant[]
  approvedCodeRunApprovalId?: string
  codeRunCode?: string
  codeRunApprovalInput?: CodeRunApprovalInput
}

// ============================================================================
// WEAVZ API FACTORY
// ============================================================================

interface WeavzApiContext {
  logs: string[]
  actionsExecuted: ActionTrace[]
}

/**
 * Create the `weavz` object injected into code-mode sandboxes.
 * Groups server tools by integrationName, eagerly resolves auth,
 * and builds weavz[piece][action] = async (input) => executeIntegrationAction(...)
 */
/**
 * Create the `weavz` object injected into code-mode sandboxes.
 * Groups server tools by integrationName, eagerly resolves auth,
 * and builds weavz[piece][action] = async (input) => executeIntegrationAction(...)
 *
 */
export async function createWeavzApi(
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  ctx: WeavzApiContext,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<Record<string, unknown>> {
  const { db, config } = runtime
  assertNoCodeNamespaceCollisions(serverTools)

  // Group tools by alias
  const toolsByAlias = new Map<string, McpServerTool[]>()
  for (const tool of serverTools) {
    const group = toolsByAlias.get(tool.integrationAlias) || []
    group.push(tool)
    toolsByAlias.set(tool.integrationAlias, group)
  }

  // Protocol auth overlays the caller's end user; callbacks retain this run identity.
  const executionEndUserId = mcpServer.endUserId || null

  // Pre-resolve auth per piece (deduplicated)
  const authCache = new Map<string, unknown>()

  async function resolveAuthForTool(tool: McpServerTool): Promise<unknown> {
    const cacheKey = tool.sourceWorkspaceIntegrationId || tool.connectionId || `default:${tool.integrationAlias}`
    if (authCache.has(cacheKey)) return authCache.get(cacheKey)

    let auth = null
    try {
      // 1. If tool was synced from a workspace integration → use strategy-based resolution
      if (tool.sourceWorkspaceIntegrationId && mcpServer.workspaceId) {
        const [pi] = await db
          .select()
          .from(workspaceIntegrations)
          .where(and(
            eq(workspaceIntegrations.id, tool.sourceWorkspaceIntegrationId),
            eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId),
            eq(workspaceIntegrations.integrationName, tool.integrationName),
          ))
          .limit(1)
        if (pi) {
          auth = await resolveWorkspaceIntegrationConnectionObserved(
            runtime, pi,
            {
              orgId: mcpServer.orgId,
              workspaceId: mcpServer.workspaceId,
              endUserId: executionEndUserId,
              workspaceIntegrationId: pi.id,
            },
            observability,
          )
          authCache.set(cacheKey, auth)
          return auth
        }
      }

      // 2. If tool has direct connectionId → use it
      if (tool.connectionId) {
        const [conn] = await db
          .select()
          .from(connections)
          .where(and(
            eq(connections.id, tool.connectionId),
            eq(connections.orgId, mcpServer.orgId),
            eq(connections.integrationName, tool.integrationName),
          ))
          .limit(1)
        if (conn) {
          if (mcpServer.workspaceId && conn.workspaceId && conn.workspaceId !== mcpServer.workspaceId) {
            throw new Error('Connection scope mismatch for this MCP server')
          }
          if (!mcpServer.workspaceId && conn.workspaceId) {
            throw new Error('Workspace-scoped connection cannot be used by this MCP server')
          }
          if (!mcpServer.endUserId && conn.endUserId) {
            throw new Error('End-user scoped connection cannot be used by this MCP server')
          }
          if (mcpServer.endUserId && conn.endUserId && conn.endUserId !== mcpServer.endUserId) {
            throw new Error('Connection belongs to a different end user')
          }
          auth = await resolveConnectionObserved(runtime, {
            integrationName: tool.integrationName,
            externalId: conn.externalId,
            orgId: mcpServer.orgId,
            workspaceId: mcpServer.workspaceId,
            endUserId: mcpServer.endUserId,
            authMethodKey: conn.authMethodKey,
          }, observability)
        }
      } else {
        // 3. Cascading resolution fallback
        auth = await resolveConnectionObserved(runtime, {
          integrationName: tool.integrationName,
          orgId: mcpServer.orgId,
          workspaceId: mcpServer.workspaceId,
          endUserId: executionEndUserId,
        }, observability)
      }
    } catch {
      // Auth may not be required
    }

    authCache.set(cacheKey, auth)
    return auth
  }

  async function generateCodeModeAuthRecoveryMessage(tool: McpServerTool, message: string): Promise<string | null> {
    if (!isRecoverableConnectionAuthError(message)) return null
    const metadata = await getIntegrationMetadata(tool.integrationName)
    return generateAuthErrorMessage(db, runtime.config.publicUrl, runtime.config.encryptionKey, mcpServer, {
      integrationName: tool.integrationName,
      integrationDisplayName: metadata?.displayName || tool.integrationAlias,
      workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
      integrationAlias: tool.integrationAlias,
    })
  }

  // Build the weavz namespace object
  const weavz: Record<string, unknown> = {}

  for (const [alias, tools] of toolsByAlias) {
    const pieceObj: Record<string, unknown> = {}

    for (const tool of tools) {
      pieceObj[codeSafeName(tool.actionName)] = async (input: Record<string, unknown> = {}) => {
        const start = Date.now()
        let actionUsageReserved = false
        const trace: ActionTrace = {
          integration: tool.integrationName,
          integrationAlias: tool.integrationAlias,
          action: tool.actionName,
          duration: 0,
          success: false,
        }

        try {
          const auth = await resolveAuthForTool(tool)
          const inputContext = await resolveMcpToolInputContext(db, mcpServer, tool, input)
          const mergedInput = inputContext.input
          const metadata = await getIntegrationMetadata(tool.integrationName)
          validateMcpToolInput(tool, metadata?.actions[tool.actionName], mergedInput)
          const approvalResult = await evaluateMcpActionApproval(db, runtime, mcpServer, tool, inputContext, {
            source: approvalOptions?.source,
            mcpAuthMethod: approvalOptions?.mcpAuthMethod,
            mcpMode: 'CODE',
            approvedPolicyIds: approvalOptions?.approvedPolicyIds,
            approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
            approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
            codeRunCode: approvalOptions?.codeRunCode,
            codeRunApprovalInput: approvalOptions?.codeRunApprovalInput,
          })
          if (approvalResult) {
            throw new Error(approvalResult.content[0]?.text || 'Approval required')
          }
          const useNativeExecutor = isNodeNativeShardIntegration(tool.integrationName)
            || shouldRouteActionViaNativeExecutor(tool.integrationName, tool.actionName, mergedInput)
          const nativeExecutor = useNativeExecutor ? getNativeExecutorBinding(runtime) : null
          if (nativeExecutor && !isNativeExecutorActionSupported(tool.integrationName, tool.actionName)) {
            throw new Error(`Native executor does not support ${tool.integrationName}/${tool.actionName} yet`)
          }

          const shouldBillAction = isBillingEnforced(config)
            && !(approvalOptions?.source === 'playground' && !config.billingCountPlayground)
          if (shouldBillAction) {
            const usageQuota = await reserveActionUsageQuota(db, runtime.cache, mcpServer.orgId, 1, { billingEnabled: true })
            actionUsageReserved = usageQuota.reserved
            enqueueBillingLimitWarning(runtime, {
              orgId: mcpServer.orgId,
              metric: 'actions',
              metricLabel: 'Monthly actions',
              current: usageQuota.current,
              limit: usageQuota.limit,
              planName: usageQuota.plan,
            })
            if (!usageQuota.allowed) {
              throw new Error(`Monthly action limit reached (${usageQuota.current}/${usageQuota.limit} on ${usageQuota.plan} plan). Upgrade at your dashboard billing page.`)
            }
          }

          let result
          // Try local execution first for normal integrations. Native-lane
          // tools go straight to the sidecar when it is configured.
          const localAction = nativeExecutor ? null : await getIntegrationAction(tool.integrationName, tool.actionName)
          if (nativeExecutor) {
            result = await executeViaNativeExecutor(runtime, nativeExecutor, {
              integrationName: tool.integrationName,
              actionName: tool.actionName,
              auth: auth as any,
              input: mergedInput,
              orgId: mcpServer.orgId,
              workspaceId: mcpServer.workspaceId || undefined,
              endUserId: mcpServer.endUserId || undefined,
              observability,
            })
          } else if (localAction) {
            result = await executeIntegrationAction(runtime, {
              integrationName: tool.integrationName,
              actionName: tool.actionName,
              auth: auth as any,
              input: mergedInput,
              orgId: mcpServer.orgId,
              workspaceId: mcpServer.workspaceId || undefined,
              workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
              integrationAlias: tool.integrationAlias,
              endUserId: mcpServer.endUserId || undefined,
              observability,
              billingExemptPlayground: approvalOptions?.source === 'playground' && approvalOptions.mcpAuthMethod === 'dashboard' && !config.billingCountPlayground,
            })
          } else {
            const shardKey = getShardBinding(tool.integrationName)
            const shardFetcher = shardKey ? runtime.config.shardBindings?.[shardKey] : null
            if (!shardFetcher) {
              const message = isNodeNativeShardIntegration(tool.integrationName)
                ? getNodeNativeUnavailableMessage(tool.integrationName)
                : `Integration '${tool.integrationName}' is not available for execution`
              throw new Error(message)
            }
            result = await executeViaShard(runtime, shardFetcher, {
              integrationName: tool.integrationName,
              actionName: tool.actionName,
              auth: auth as any,
              input: mergedInput,
              orgId: mcpServer.orgId,
              workspaceId: mcpServer.workspaceId || undefined,
              endUserId: mcpServer.endUserId || undefined,
              observability,
            })
          }

          if (shouldBillAction && !actionUsageReserved) {
            await incrementUsage(db, mcpServer.orgId, 'actionExecutions').catch((err) => {
              console.error('[Usage] Failed to increment Code Mode action executions:', err)
            })
          }

          trace.duration = Date.now() - start
          trace.success = true
          ctx.actionsExecuted.push(trace)
          return result.output
        } catch (error: unknown) {
          if (actionUsageReserved) {
            await releaseUsage(db, mcpServer.orgId, 'actionExecutions').catch((err) => {
              console.error('[Usage] Failed to release Code Mode action reservation:', err)
            })
          }
          const message = error instanceof Error ? error.message : String(error)
          const authMessage = await generateCodeModeAuthRecoveryMessage(tool, message).catch((err) => {
            console.error('[MCP Auth] Failed to generate Code Mode auth recovery message:', err)
            return null
          })
          trace.duration = Date.now() - start
          trace.error = authMessage || message
          ctx.actionsExecuted.push(trace)
          throw new Error(authMessage || message)
        }
      }
    }

    weavz[codeSafeName(alias)] = pieceObj
  }

  // Add $options helper for dropdown resolution
  weavz.$options = async (
    requestedAlias: string,
    action: string,
    propName: string,
    context?: Record<string, unknown>,
    alias?: string,
  ) => {
    let tool: McpServerTool | undefined
    if (alias) {
      tool = serverTools.find((t) => t.integrationAlias === alias && t.actionName === action)
      if (!tool) throw new Error(`Tool not found: ${alias}/${action}`)
      if (tool.integrationAlias !== requestedAlias && codeSafeName(tool.integrationAlias) !== requestedAlias) {
        throw new Error('Alias mismatch')
      }
    } else {
      const aliasCandidates = serverTools.filter((t) =>
        (t.integrationAlias === requestedAlias || codeSafeName(t.integrationAlias) === requestedAlias) && t.actionName === action
      )
      if (aliasCandidates.length === 1) {
        tool = aliasCandidates[0]
      } else if (aliasCandidates.length > 1) {
        throw new Error(`Ambiguous tool for alias ${requestedAlias}/${action}. Provide a unique alias.`)
      }
    }
    if (!tool) throw new Error(`Tool not found for alias ${requestedAlias}/${action}`)

    const integration = tool.integrationName
    const metadata = await getIntegrationMetadata(integration)
    if (!metadata) throw new Error(`Integration not found: ${integration}`)
    const actionMeta = metadata.actions[action]
    if (!actionMeta) throw new Error(`Action not found: ${integration}/${action}`)

    const { getIntegrationAction: getRawAction } = await import('@weavz/core/integrations')
    const rawAction = await getRawAction(integration, action)
    if (!rawAction) throw new Error(`Raw action not found: ${integration}/${action}`)

    const rawProp = rawAction.props[propName] as Record<string, unknown> | undefined
    if (!rawProp || typeof rawProp.options !== 'function') {
      throw new Error(`Property ${propName} has no options function`)
    }

    let auth = null
    auth = await resolveAuthForTool(tool)
    const input = await resolveMcpToolInput(db, mcpServer, tool, context || {})
    const scopedAuth = scopeResolvedAuthForAction(auth)

    const optionsFn = rawProp.options as (
      input: Record<string, unknown>,
      ctx: { searchValue?: string }
    ) => Promise<{ options: Array<{ label: string; value: unknown }> }>

    try {
      return await optionsFn({ auth: scopedAuth, ...input }, { searchValue: '' })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const authMessage = await generateCodeModeAuthRecoveryMessage(tool, message).catch((err) => {
        console.error('[MCP Auth] Failed to generate Code Mode options auth recovery message:', err)
        return null
      })
      throw new Error(authMessage || message)
    }
  }

  weavz.$schema = async (
    requestedAlias: string,
    action: string,
    context: Record<string, unknown> = {},
    alias?: string,
  ) => {
    const tool = resolveCodeModeProbeTool(serverTools, requestedAlias, action, alias)
    return buildCodeModeSchemaProbe(
      db,
      mcpServer,
      tool,
      isPlainRecord(context) ? context : {},
      {
        resolveAuthForTool,
        formatAuthError: generateCodeModeAuthRecoveryMessage,
      },
    )
  }

  weavz.$validate = async (
    requestedAlias: string,
    action: string,
    input: Record<string, unknown> = {},
    alias?: string,
  ) => {
    const tool = resolveCodeModeProbeTool(serverTools, requestedAlias, action, alias)
    return validateCodeModeInputProbe(
      db,
      mcpServer,
      tool,
      isPlainRecord(input) ? input : {},
      {
        resolveAuthForTool,
        formatAuthError: generateCodeModeAuthRecoveryMessage,
      },
    )
  }

  return weavz
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// ============================================================================
// SANDBOX EXECUTION (QuickJS WASM)
// ============================================================================

/**
 * Execute user code in a QuickJS WASM sandbox with access to the weavz API.
 * Works identically on Node.js and Cloudflare Workers — no unsafe_eval needed.
 *
 * Async weavz.* calls are bridged via QuickJS deferred promises:
 * host functions return a QuickJS promise, the native async work runs outside
 * the VM, and the deferred is resolved/rejected when it completes.
 */
export async function executeSandboxCode(
  code: string,
  weavzApi: Record<string, unknown>,
  ctx: WeavzApiContext,
  timeoutMs = CODE_MODE_SANDBOX_TIMEOUT_MS
): Promise<SandboxResult> {
  const start = Date.now()
  const consoleLogs = ctx.logs

  try {
    const QuickJS = await getQuickJSModule()
    const { shouldInterruptAfterDeadline } = await import('quickjs-emscripten')
    const runtime = QuickJS.newRuntime()
    runtime.setMemoryLimit(10 * 1024 * 1024) // 10MB
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs))

    const context = runtime.newContext()

    try {
      // Install console
      installQuickJSConsole(context, consoleLogs)

      // Install weavz namespace with deferred promise bridges
      const pendingPromises: Promise<void>[] = []
      installWeavzNamespace(context, runtime, weavzApi, pendingPromises)

      // Wrap in async IIFE for top-level await support.
      const wrappedCode = `(async () => {\n${captureLastExpressionReturn(code)}\n})()`
      const evalResult = context.evalCode(wrappedCode, 'weavz-code-mode.js')

      if (evalResult.error) {
        const errVal = context.dump(evalResult.error)
        evalResult.error.dispose()
        throw new Error(extractErrorMessage(errVal))
      }

      const promiseHandle = evalResult.value

      // Process async operations — each resolved deferred triggers executePendingJobs
      // via its settled callback, but we need to wait for all native promises
      while (pendingPromises.length > 0) {
        const batch = pendingPromises.splice(0)
        await Promise.all(batch)
      }

      // Final job processing
      runtime.executePendingJobs()

      // Read promise result
      const state = context.getPromiseState(promiseHandle)
      let output: unknown

      if (state.type === 'fulfilled') {
        output = state.value ? context.dump(state.value) : undefined
        state.value?.dispose()
      } else if (state.type === 'rejected') {
        let errMsg = 'Unknown error'
        if (state.error) {
          const errVal = context.dump(state.error)
          errMsg = extractErrorMessage(errVal)
          state.error.dispose()
        }
        promiseHandle.dispose()
        throw new Error(errMsg)
      } else {
        promiseHandle.dispose()
        throw new Error('Code execution did not complete (promise still pending)')
      }

      promiseHandle.dispose()

      return {
        success: true,
        output,
        logs: consoleLogs,
        actionsExecuted: ctx.actionsExecuted,
        duration: Date.now() - start,
      }
    } finally {
      context.dispose()
      runtime.dispose()
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      success: false,
      output: null,
      logs: consoleLogs,
      actionsExecuted: ctx.actionsExecuted,
      duration: Date.now() - start,
      error: message,
    }
  }
}

// ============================================================================
// QUICKJS HELPERS
// ============================================================================

/**
 * Install console.log/warn/error/info in a QuickJS context with log capture.
 */
function installQuickJSConsole(context: QuickJSContext, logs: string[]): void {
  const consoleHandle = context.newObject()

  for (const [method, prefix] of Object.entries({
    log: '',
    warn: '[warn] ',
    error: '[error] ',
    info: '',
  })) {
    const fnHandle = context.newFunction(method, (...args: QuickJSHandle[]) => {
      const message = args.map((h) => {
        try { return String(context.dump(h)) }
        catch { return '[object]' }
      }).join(' ')
      logs.push(prefix ? `${prefix}${message}` : message)
    })
    context.setProp(consoleHandle, method, fnHandle)
    fnHandle.dispose()
  }

  context.setProp(context.global, 'console', consoleHandle)
  consoleHandle.dispose()
}

/**
 * Extract error message from a QuickJS-dumped Error value.
 * QuickJS dumps Error objects as { message: "..." } rather than plain strings.
 */
function extractErrorMessage(val: unknown): string {
  if (typeof val === 'object' && val !== null && 'message' in val) {
    return String((val as { message: unknown }).message)
  }
  return String(val)
}

/**
 * Marshal a JS value into a QuickJS handle via JSON roundtrip.
 */
function marshalToQuickJS(context: QuickJSContext, value: unknown): QuickJSHandle {
  if (value === undefined) return context.undefined
  if (value === null) return context.null
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return context.undefined
    return context.unwrapResult(context.evalCode(`(${json})`))
  } catch {
    return context.undefined
  }
}

/**
 * Install the weavz namespace in a QuickJS context.
 * Each async host function is bridged via a deferred QuickJS promise.
 */
function installWeavzNamespace(
  context: QuickJSContext,
  runtime: QuickJSRuntime,
  weavzApi: Record<string, unknown>,
  pendingPromises: Promise<void>[]
): void {
  const weavzHandle = context.newObject()

  for (const [key, value] of Object.entries(weavzApi)) {
    if (typeof value === 'function') {
      // Top-level async function (e.g. $options)
      const fnHandle = context.newFunction(key, (...argHandles: QuickJSHandle[]) => {
        const args = argHandles.map((h) => context.dump(h))
        const deferred = context.newPromise()

        const promise = (value as Function)(...args)
          .then((result: unknown) => {
            const handle = marshalToQuickJS(context, result)
            deferred.resolve(handle)
            if (handle !== context.undefined && handle !== context.null) handle.dispose()
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err)
            const errHandle = context.newError(msg)
            deferred.reject(errHandle)
            errHandle.dispose()
          })

        pendingPromises.push(promise)
        deferred.settled.then(() => runtime.executePendingJobs())
        return deferred.handle
      })
      context.setProp(weavzHandle, key, fnHandle)
      fnHandle.dispose()
    } else if (typeof value === 'object' && value !== null) {
      // Piece namespace with action functions
      const pieceHandle = context.newObject()
      for (const [actionName, actionFn] of Object.entries(value as Record<string, unknown>)) {
        if (typeof actionFn !== 'function') continue

        const fnHandle = context.newFunction(actionName, (...argHandles: QuickJSHandle[]) => {
          const input = argHandles.length > 0 ? context.dump(argHandles[0]) : {}
          const deferred = context.newPromise()

          const promise = (actionFn as Function)(input)
            .then((result: unknown) => {
              const handle = marshalToQuickJS(context, result)
              deferred.resolve(handle)
              if (handle !== context.undefined && handle !== context.null) handle.dispose()
            })
            .catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err)
              const errHandle = context.newError(msg)
              deferred.reject(errHandle)
              errHandle.dispose()
            })

          pendingPromises.push(promise)
          deferred.settled.then(() => runtime.executePendingJobs())
          return deferred.handle
        })
        context.setProp(pieceHandle, actionName, fnHandle)
        fnHandle.dispose()
      }
      context.setProp(weavzHandle, key, pieceHandle)
      pieceHandle.dispose()
    }
  }

  context.setProp(context.global, 'weavz', weavzHandle)
  weavzHandle.dispose()
}
