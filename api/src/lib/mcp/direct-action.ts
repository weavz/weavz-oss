import { publicOperation, publicToolName, publicToolStillEnabled, type McpConnectorAccessProfile } from './public-profile'
import { connections, mcpServerTools, workspaceIntegrations } from '@weavz/core/db'
import type { Database, McpServer, McpServerTool } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { Logger, ObservabilityContext } from '@weavz/core/observability'
import { logActivity } from '@weavz/core/observability'
import { incrementUsage, isBillingEnforced, releaseUsage, reserveActionUsageQuota } from '@weavz/core/billing'
import { and, eq } from 'drizzle-orm'
import { executeIntegrationAction } from '../actions/execute'
import { scopeResolvedAuthForAction } from '../actions/scope-auth'
import { enqueueBillingLimitWarning } from '../billing/limit-warnings'
import { executeViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorActionSupported, shouldRouteActionViaNativeExecutor } from '../native-executor/native-executor'
import { resolveConnectionObserved, resolveWorkspaceIntegrationConnectionObserved } from '../observability/connections'
import { recordOperationSpan } from '../observability/spans'
import { resolvePropertyViaShard, executeViaShard } from '../shards/shard-executor'
import { getNodeNativeUnavailableMessage, getShardBinding, isNodeNativeShardIntegration } from '../shards/shard-router'
import { getIntegrationAction, getIntegrationMetadata } from '@weavz/core/integrations'
import {
  buildCodeModeSchemaProbe,
  CodeModeProbeError,
  resolveCodeModeProbeTool,
  validateCodeModeInputProbe,
} from './schema-probe'
import { codeSafeName } from './code-names'
import { evaluateMcpActionApproval } from './approval-gate'
import { buildLinkPresentationFromOutput, connectorPresentationMeta, formatLinksText } from './presentation'
import { isMcpAppEnabled } from './connector-profile'
import { validateMcpToolInput } from './input-validation'
import { resolveMcpToolInput, resolveMcpToolInputContext } from './tool-input'
import { DYNAMIC_DASHBOARD_VIEW, formatDashboardText, isDynamicDashboardEnvelope } from '@weavz/dashboard-core'
import { dynamicDashboardPresentationMeta } from './dynamic-dashboard-ui'
import { redactError, redactSensitiveTokens, redactSensitiveValue } from '../security/redact'

export type McpToolResult = {
  structuredContent?: Record<string, unknown>
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  isError?: boolean
  _meta?: Record<string, unknown>
}

export type McpDirectActionMode = 'TOOLS' | 'CODE'

type DirectActionOptions = {
  connectorProfile?: McpConnectorAccessProfile
  toolName: string
  mcpMode: McpDirectActionMode
  source?: string
  observability?: ObservabilityContext
  logger?: Logger
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  outputEnvelope?: boolean
  idempotencyKey?: string | null
}

export type DirectActionLookup = {
  id: string
  alias: string
  action: string
}

export function actionCanonicalId(tool: Pick<McpServerTool, 'integrationAlias' | 'actionName'>): string {
  return `${tool.integrationAlias}.${codeSafeName(tool.actionName)}`
}

function structuredRecoveryError(error: unknown): Record<string, unknown> | null {
  if (!error || typeof error !== 'object') return null
  const record = error as Record<string, unknown>
  const recovery = record.recovery && typeof record.recovery === 'object'
    ? record.recovery as Record<string, unknown>
    : null
  const code = typeof record.code === 'string'
    ? record.code
    : (typeof recovery?.code === 'string' ? recovery.code : undefined)
  if (!code && !recovery) return null
  const sanitizedRecovery = recovery ? redactSensitiveValue(recovery) : null
  return {
    ...(code ? { code } : {}),
    ...(typeof record.recoverable === 'boolean' ? { recoverable: record.recoverable } : {}),
    ...(typeof record.recommendedAction === 'string' ? { recommendedAction: record.recommendedAction } : {}),
    ...(sanitizedRecovery ? { recovery: sanitizedRecovery } : {}),
  }
}

export function parseDirectActionLookup(args: Record<string, unknown>): DirectActionLookup {
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (id) {
    const separator = id.lastIndexOf('.')
    if (separator <= 0 || separator === id.length - 1) {
      throw new CodeModeProbeError('Direct action id must use canonical form alias.action, for example gmail.send_email.', 400)
    }
    return {
      id,
      alias: id.slice(0, separator),
      action: id.slice(separator + 1),
    }
  }

  const alias = typeof args.alias === 'string' ? args.alias.trim() : ''
  const action = typeof args.action === 'string' ? args.action.trim() : ''
  if (!alias || !action) {
    throw new CodeModeProbeError('Missing direct action id. Pass id as alias.action.', 400)
  }
  return { id: `${alias}.${action}`, alias, action }
}

export function resolveDirectActionTool(serverTools: McpServerTool[], args: Record<string, unknown>): McpServerTool {
  const lookup = parseDirectActionLookup(args)
  return resolveCodeModeProbeTool(serverTools, lookup.alias, lookup.action)
}

export async function findToolByName(
  db: Database,
  mcpServerId: string,
  name: string
): Promise<McpServerTool | null> {
  const parts = name.split('__')
  if (parts.length === 2) {
    const [byAliasAction] = await db
      .select()
      .from(mcpServerTools)
      .where(
        and(
          eq(mcpServerTools.mcpServerId, mcpServerId),
          eq(mcpServerTools.integrationAlias, parts[0]),
          eq(mcpServerTools.actionName, parts[1])
        )
      )
      .limit(1)

    if (byAliasAction) return byAliasAction
  }

  return null
}

export async function listServerTools(db: Database, mcpServer: McpServer): Promise<McpServerTool[]> {
  return db
    .select()
    .from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, mcpServer.id))
    .orderBy(mcpServerTools.sortOrder)
}

export async function buildMcpDirectActionInfo(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const tool = resolveDirectActionTool(serverTools, args)
  const context = isRecord(args.input) ? args.input : isRecord(args.context) ? args.context : {}
  const schema = await buildCodeModeSchemaProbe(db, mcpServer, tool, context, schemaProbeOptions(db, runtime, mcpServer))
  return {
    status: 'ok',
    id: actionCanonicalId(tool),
    alias: tool.integrationAlias,
    functionName: codeSafeName(tool.actionName),
    actionName: tool.actionName,
    integrationName: tool.integrationName,
    displayName: schema.displayName,
    description: schema.description,
    inputSchema: schema.inputSchema,
    hiddenKeys: schema.hiddenKeys,
    enforcedKeys: schema.enforcedKeys,
    prefilledKeys: schema.prefilledKeys,
    metadataDefaultKeys: schema.metadataDefaultKeys,
    partialIds: schema.partialIds,
    outputSchema: schema.outputSchema,
    sampleData: schema.sampleData,
    instructions: [
      'Use this canonical id for execution. Do not execute natural-language search text.',
      ...schema.instructions,
    ],
  }
}

export async function validateMcpDirectActionInput(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const tool = resolveDirectActionTool(serverTools, args)
  const input = isRecord(args.input) ? args.input : {}
  const validation = await validateCodeModeInputProbe(db, mcpServer, tool, input, schemaProbeOptions(db, runtime, mcpServer))
  return {
    ...validation,
    status: validation.valid ? 'valid' : 'invalid',
    id: actionCanonicalId(tool),
    alias: tool.integrationAlias,
    functionName: codeSafeName(tool.actionName),
    actionName: tool.actionName,
    integrationName: tool.integrationName,
  }
}

export async function resolveMcpDirectActionOptions(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const tool = resolveDirectActionTool(serverTools, args)
  const propertyName = typeof args.property === 'string'
    ? args.property.trim()
    : typeof args.propertyName === 'string'
      ? args.propertyName.trim()
      : ''
  if (!propertyName) throw new CodeModeProbeError('property is required', 400)

  const metadata = await getIntegrationMetadata(tool.integrationName)
  const actionMeta = metadata?.actions[tool.actionName]
  const prop = actionMeta?.props?.[propertyName]
  if (!metadata || !actionMeta || !prop) {
    throw new CodeModeProbeError(`Property not found: ${tool.integrationAlias}.${codeSafeName(tool.actionName)}.${propertyName}`, 404)
  }

  const inputArgs = isRecord(args.input) ? args.input : {}
  const schema = await buildCodeModeSchemaProbe(db, mcpServer, tool, inputArgs, schemaProbeOptions(db, runtime, mcpServer))
  const visibleProperties = isRecord(schema.inputSchema?.properties) ? schema.inputSchema.properties : {}
  const hidden = new Set([
    ...schema.hiddenKeys,
    ...schema.enforcedKeys,
    ...schema.prefilledKeys,
  ])
  if (hidden.has(propertyName) || !Object.prototype.hasOwnProperty.call(visibleProperties, propertyName)) {
    throw new CodeModeProbeError(`Property ${propertyName} is preconfigured or hidden and does not expose options to agents.`, 400)
  }

  if (prop.type === 'STATIC_DROPDOWN' || prop.type === 'STATIC_MULTI_SELECT_DROPDOWN') {
    return actionOptionsPayload(tool, propertyName, {
      disabled: false,
      placeholder: undefined,
      options: prop.options?.options || [],
      source: 'static',
    })
  }

  if (prop.type !== 'DROPDOWN' && prop.type !== 'MULTI_SELECT_DROPDOWN') {
    throw new CodeModeProbeError(`Property ${propertyName} does not expose selectable options.`, 400)
  }

  const auth = await resolveDirectActionConnection(db, runtime, mcpServer, tool, undefined, undefined)
  const scopedAuth = scopeResolvedAuthForAction(auth?.value || null)
  const input = await resolveMcpToolInput(db, mcpServer, tool, inputArgs)
  const searchValue = typeof args.searchValue === 'string'
    ? args.searchValue
    : typeof args.search === 'string'
      ? args.search
      : undefined

  const rawAction = await getIntegrationAction(tool.integrationName, tool.actionName)
  const rawProp = rawAction?.props[propertyName] as Record<string, unknown> | undefined
  if (rawProp && typeof rawProp.options === 'function') {
    const optionsFn = rawProp.options as (
      input: Record<string, unknown>,
      ctx: { searchValue?: string }
    ) => Promise<{ disabled?: boolean; placeholder?: string; options: Array<{ label: string; value: unknown }> }>
    const result = await optionsFn({ auth: scopedAuth, ...input }, { searchValue })
    return actionOptionsPayload(tool, propertyName, {
      disabled: result.disabled || false,
      placeholder: result.placeholder,
      options: result.options || [],
      source: 'local',
    })
  }

  const shardKey = getShardBinding(tool.integrationName)
  const shardFetcher = shardKey ? runtime.config.shardBindings?.[shardKey] : null
  if (!shardFetcher) {
    const text = isNodeNativeShardIntegration(tool.integrationName)
      ? getNodeNativeUnavailableMessage(tool.integrationName)
      : `Integration '${tool.integrationName}' is not available for property options`
    throw new CodeModeProbeError(text, 503)
  }

  const shardResult = await resolvePropertyViaShard(runtime, shardFetcher, {
    integrationName: tool.integrationName,
    actionName: tool.actionName,
    propertyName,
    auth: scopedAuth as Record<string, unknown> | null,
    input,
    searchValue,
    observability: undefined,
  })
  if (!shardResult.success) throw new CodeModeProbeError(shardResult.error, 502)
  const result = shardResult.result as { disabled?: boolean; placeholder?: string; options?: Array<{ label: string; value: unknown }> }
  return actionOptionsPayload(tool, propertyName, {
    disabled: result.disabled || false,
    placeholder: result.placeholder,
    options: result.options || [],
    source: 'shard',
  })
}

export async function executeMcpDirectAction(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  args: Record<string, unknown>,
  options: DirectActionOptions,
): Promise<McpToolResult> {
  if (options.connectorProfile && (!publicOperation(tool.integrationName, tool.actionName) || options.toolName !== publicToolName(tool))) {
    return { content: [{ type: 'text', text: 'This operation is unavailable in this connector.' }], isError: true }
  }
  const startedAt = Date.now()
  let actionUsageReserved = false
  const isPlayground = options.source === 'playground'
  const countPlayground = !!runtime.config.billingCountPlayground
  const billingEnabled = isBillingEnforced(runtime.config)
  const shouldEnforceBilling = billingEnabled && (!isPlayground || countPlayground)
  const inputArgs = isRecord(args.input) ? args.input : args
  let resolvedInput = isRecord(inputArgs) ? inputArgs : {}

  const formatEarlyError = (input: Record<string, unknown>, message: string, code: string): McpToolResult => {
    if (options.outputEnvelope) {
      return formatDirectActionErrorResult(mcpServer, tool, input, Date.now() - startedAt, options.idempotencyKey, message, code)
    }
    return {
      content: [{ type: 'text', text: `Error: ${message}` }],
      isError: true,
    }
  }

  const reserveActionQuotaResult = async (input: Record<string, unknown>): Promise<McpToolResult | null> => {
    if (!shouldEnforceBilling) return null
    const usageQuota = await reserveActionUsageQuota(db, runtime.cache, mcpServer.orgId, 1, { billingEnabled })
    actionUsageReserved = usageQuota.reserved
    enqueueBillingLimitWarning(runtime, {
      orgId: mcpServer.orgId,
      metric: 'actions',
      metricLabel: 'Monthly actions',
      current: usageQuota.current,
      limit: usageQuota.limit,
      planName: usageQuota.plan,
    })
    if (usageQuota.allowed) return null
    return formatEarlyError(input, options.connectorProfile ? 'Monthly action capacity reached. This operation is unavailable until capacity resets.' : `Monthly action limit reached (${usageQuota.current}/${usageQuota.limit} on ${usageQuota.plan} plan). Upgrade at your dashboard billing page.`, 'ACTION_LIMIT_REACHED')
  }

  try {
    const auth = await resolveDirectActionConnection(db, runtime, mcpServer, tool, options.observability, options.logger)
    const inputContext = await resolveMcpToolInputContext(db, mcpServer, tool, inputArgs)
    const input = inputContext.input
    resolvedInput = input
    const metadata = await getIntegrationMetadata(tool.integrationName)
    validateMcpToolInput(tool, metadata?.actions[tool.actionName], input)

    if (options.connectorProfile && !await publicToolStillEnabled(db, mcpServer, tool)) {
      return { content: [{ type: 'text', text: 'This operation is no longer enabled in this workspace.' }], isError: true }
    }
    const approvalResponse = await evaluateMcpActionApproval(db, runtime, mcpServer, tool, inputContext, {
      source: options.source,
      connectorProfile: options.connectorProfile,
      observability: options.observability,
      logger: options.logger,
      mcpAuthMethod: options.mcpAuthMethod,
      mcpMode: options.mcpMode,
      idempotencyKey: options.idempotencyKey,
    })
    if (approvalResponse) {
      const durationMs = Date.now() - startedAt
      const approvalResult = approvalResponse as McpToolResult
      return options.outputEnvelope
        ? formatDirectActionApprovalResult(mcpServer, tool, input, approvalResult, durationMs, options.idempotencyKey)
        : withMcpAppPresentationMeta(mcpServer, approvalResult) as McpToolResult
    }

    const useNativeExecutor = isNodeNativeShardIntegration(tool.integrationName)
      || shouldRouteActionViaNativeExecutor(tool.integrationName, tool.actionName, input)
    const nativeExecutor = useNativeExecutor ? getNativeExecutorBinding(runtime) : null
    if (nativeExecutor && !isNativeExecutorActionSupported(tool.integrationName, tool.actionName)) {
      return formatEarlyError(input, `Native executor does not support ${tool.integrationName}/${tool.actionName} yet`, 'NATIVE_EXECUTOR_UNSUPPORTED')
    }

    let result: { output: unknown }
    const localAction = nativeExecutor ? null : await getIntegrationAction(tool.integrationName, tool.actionName)
    if (nativeExecutor) {
      const quotaResponse = await reserveActionQuotaResult(input)
      if (quotaResponse) return quotaResponse
      result = await executeViaNativeExecutor(runtime, nativeExecutor, {
        integrationName: tool.integrationName,
        actionName: tool.actionName,
        auth,
        input,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        endUserId: mcpServer.endUserId || undefined,
        observability: options.observability,
      })
    } else if (localAction) {
      const quotaResponse = await reserveActionQuotaResult(input)
      if (quotaResponse) return quotaResponse
      result = await executeIntegrationAction(runtime, {
        integrationName: tool.integrationName,
        actionName: tool.actionName,
        auth,
        input,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
        integrationAlias: tool.integrationAlias,
        endUserId: mcpServer.endUserId || undefined,
        observability: options.observability,
        billingExemptPlayground: options.source === 'playground' && options.mcpAuthMethod === 'dashboard' && !runtime.config.billingCountPlayground,
      })
    } else {
      const shardKey = getShardBinding(tool.integrationName)
      const shardFetcher = shardKey ? runtime.config.shardBindings?.[shardKey] : null
      if (!shardFetcher) {
        const text = isNodeNativeShardIntegration(tool.integrationName)
          ? getNodeNativeUnavailableMessage(tool.integrationName)
          : `Integration '${tool.integrationName}' is not available for execution`
        return formatEarlyError(input, text, 'EXECUTION_UNAVAILABLE')
      }
      const quotaResponse = await reserveActionQuotaResult(input)
      if (quotaResponse) return quotaResponse
      result = await executeViaShard(runtime, shardFetcher, {
        integrationName: tool.integrationName,
        actionName: tool.actionName,
        input,
        auth,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId || undefined,
        endUserId: mcpServer.endUserId || undefined,
        observability: options.observability,
      })
    }

    recordActionSuccess(db, runtime, mcpServer, tool, options, startedAt)

    if (!isPlayground || countPlayground) {
      if (!actionUsageReserved) {
        const usagePromise = incrementUsage(db, mcpServer.orgId, 'actionExecutions').catch((err) => {
          console.error('[Usage] Failed to increment MCP tool action executions:', err)
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(usagePromise)
      }
    }

    const durationMs = Date.now() - startedAt
    return options.outputEnvelope
      ? formatDirectActionResult(mcpServer, tool, input, result.output, durationMs, options.idempotencyKey)
      : formatIntegrationToolResult(mcpServer, result.output)
  } catch (error: unknown) {
    if (actionUsageReserved) {
      await releaseUsage(db, mcpServer.orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to release MCP tool action reservation:', err)
      })
    }
    const rawMessage = error instanceof Error ? error.message : String(error)
    const message = redactSensitiveTokens(rawMessage)
    const recoveryError = structuredRecoveryError(error)
    recordActionError(db, runtime, mcpServer, tool, options, startedAt, message, redactError(error))
    const authMessage = await generateRecoverableToolAuthErrorMessage(db, runtime, mcpServer, tool, rawMessage).catch((err) => {
      console.error('[MCP Auth] Failed to generate tool auth recovery message:', err)
      return null
    })
    return {
      content: [{ type: 'text', text: `Error: ${authMessage || message}` }],
      isError: true,
      ...(options.outputEnvelope ? {
        structuredContent: directActionBaseEnvelope(tool, resolvedInput, Date.now() - startedAt, options.idempotencyKey, {
          status: 'error',
          output: null,
          error: { message: authMessage || message, ...(recoveryError || {}) },
        }),
      } : {}),
    }
  }
}

export async function toolActionRequiresConnection(tool: McpServerTool): Promise<boolean> {
  const metadata = await getIntegrationMetadata(tool.integrationName)
  const action = metadata?.actions?.[tool.actionName]
  return Boolean(action?.requireAuth && metadata?.auth && metadata.auth.type !== 'NONE')
}

function schemaProbeOptions(db: Database, runtime: Runtime, mcpServer: McpServer) {
  return {
    resolveAuthForTool: (tool: McpServerTool) => resolveDirectActionConnection(db, runtime, mcpServer, tool),
    formatAuthError: (tool: McpServerTool, message: string) => generateRecoverableToolAuthErrorMessage(db, runtime, mcpServer, tool, message),
  }
}

async function generateToolAuthErrorMessage(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
): Promise<string | null> {
  const meta = await getIntegrationMetadata(tool.integrationName)
  const displayName = meta?.displayName || tool.integrationAlias
  const { generateAuthErrorMessage } = await import('./auth-error')
  return generateAuthErrorMessage(db, runtime.config.publicUrl, runtime.config.encryptionKey, mcpServer, {
    integrationName: tool.integrationName,
    integrationDisplayName: displayName,
    workspaceIntegrationId: tool.sourceWorkspaceIntegrationId,
    integrationAlias: tool.integrationAlias,
  })
}

async function generateRecoverableToolAuthErrorMessage(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  message: string,
): Promise<string | null> {
  const { isRecoverableConnectionAuthError } = await import('./auth-error')
  if (!isRecoverableConnectionAuthError(message)) return null
  return generateToolAuthErrorMessage(db, runtime, mcpServer, tool)
}

async function resolveDirectActionConnection(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  observability?: ObservabilityContext,
  logger?: Logger,
): Promise<import('@weavz/core/connections').DecryptedConnection | null> {
  if (!await toolActionRequiresConnection(tool)) return null
  const creatorEndUserId = mcpServer.endUserId || null

  if (tool.sourceWorkspaceIntegrationId && mcpServer.workspaceId) {
    const [pi] = await db.select().from(workspaceIntegrations)
      .where(and(
        eq(workspaceIntegrations.id, tool.sourceWorkspaceIntegrationId),
        eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId),
        eq(workspaceIntegrations.integrationName, tool.integrationName),
      ))
      .limit(1)

    if (pi) {
      try {
        return await resolveWorkspaceIntegrationConnectionObserved(runtime, pi, {
          orgId: mcpServer.orgId,
          workspaceId: mcpServer.workspaceId,
          endUserId: creatorEndUserId,
          workspaceIntegrationId: pi.id,
        }, observability, logger)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg === 'CONNECTION_REMOVED') throw new Error(`Connection has been removed for '${tool.integrationAlias}'`)
        if (msg === 'USER_CONNECTION_REQUIRED' || msg === 'USER_AUTH_REQUIRED') {
          const authMsg = await generateToolAuthErrorMessage(db, runtime, mcpServer, tool)
          if (authMsg) throw new Error(authMsg)
          throw new Error(msg === 'USER_AUTH_REQUIRED'
            ? 'This tool requires a user connection but the MCP server has no user context.'
            : `This tool requires a user connection. No ${tool.integrationName} connection found.`)
        }
        throw err
      }
    }
  }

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
      return resolveConnectionObserved(runtime, {
        integrationName: tool.integrationName,
        externalId: conn.externalId,
        orgId: mcpServer.orgId,
        workspaceId: mcpServer.workspaceId,
        endUserId: mcpServer.endUserId,
        authMethodKey: conn.authMethodKey,
      }, observability, logger)
    }
    return null
  }

  try {
    return await resolveConnectionObserved(runtime, {
      integrationName: tool.integrationName,
      orgId: mcpServer.orgId,
      workspaceId: mcpServer.workspaceId,
      endUserId: creatorEndUserId,
    }, observability, logger)
  } catch {
    return null
  }
}

function actionOptionsPayload(
  tool: McpServerTool,
  propertyName: string,
  result: {
    disabled?: boolean
    placeholder?: string
    options: Array<{ label: string; value: unknown }>
    source: string
  },
): Record<string, unknown> {
  return {
    status: 'ok',
    id: actionCanonicalId(tool),
    alias: tool.integrationAlias,
    functionName: codeSafeName(tool.actionName),
    actionName: tool.actionName,
    integrationName: tool.integrationName,
    property: propertyName,
    disabled: result.disabled || false,
    placeholder: result.placeholder,
    options: result.options,
    source: result.source,
  }
}

function recordActionSuccess(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  options: DirectActionOptions,
  startedAt: number,
): void {
  recordOperationSpan({
    runtime,
    context: options.observability,
    logger: options.logger,
    name: 'weavz.mcp.tool_call',
    startedAt,
    attributes: {
      'org.id': mcpServer.orgId,
      'workspace.id': mcpServer.workspaceId,
      'end_user.id': mcpServer.endUserId,
      'mcp.server_id': mcpServer.id,
      'mcp.mode': options.mcpMode,
      'mcp.tool': options.toolName,
      'integration.name': tool.integrationName,
      'integration.alias': tool.integrationAlias,
      'action.name': tool.actionName,
      source: options.source,
    },
    alwaysExport: true,
  })

  const toolLogPromise = logActivity(db, {
    orgId: mcpServer.orgId,
    type: 'mcp.tool_called',
    integrationName: tool.integrationName,
    actionName: tool.actionName,
    resourceId: mcpServer.id,
    status: 'success',
    duration: Date.now() - startedAt,
    workspaceId: mcpServer.workspaceId || undefined,
    metadata: {
      serverId: mcpServer.id,
      toolName: options.toolName,
      mode: options.mcpMode,
      source: options.source || 'mcp',
      mcpAuthMethod: options.mcpAuthMethod || null,
      endUserId: mcpServer.endUserId || null,
      integrationAlias: tool.integrationAlias,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(toolLogPromise)
}

function recordActionError(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  options: DirectActionOptions,
  startedAt: number,
  message: string,
  error: unknown,
): void {
  recordOperationSpan({
    runtime,
    context: options.observability,
    logger: options.logger,
    name: 'weavz.mcp.tool_call',
    startedAt,
    attributes: {
      'org.id': mcpServer.orgId,
      'workspace.id': mcpServer.workspaceId,
      'end_user.id': mcpServer.endUserId,
      'mcp.server_id': mcpServer.id,
      'mcp.mode': options.mcpMode,
      'mcp.tool': options.toolName,
      'integration.name': tool.integrationName,
      'integration.alias': tool.integrationAlias,
      'action.name': tool.actionName,
      source: options.source,
    },
    error,
    alwaysExport: true,
  })
  const toolErrLogPromise = logActivity(db, {
    orgId: mcpServer.orgId,
    type: 'mcp.tool_called',
    integrationName: tool.integrationName,
    actionName: tool.actionName,
    resourceId: mcpServer.id,
    status: 'error',
    duration: Date.now() - startedAt,
    workspaceId: mcpServer.workspaceId || undefined,
    metadata: {
      serverId: mcpServer.id,
      toolName: options.toolName,
      mode: options.mcpMode,
      source: options.source || 'mcp',
      mcpAuthMethod: options.mcpAuthMethod || null,
      integrationAlias: tool.integrationAlias,
      error: message,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(toolErrLogPromise)
}

function directActionBaseEnvelope(
  tool: McpServerTool,
  input: Record<string, unknown>,
  durationMs: number,
  idempotencyKey: string | null | undefined,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    status: 'executed',
    id: actionCanonicalId(tool),
    alias: tool.integrationAlias,
    functionName: codeSafeName(tool.actionName),
    actionName: tool.actionName,
    integrationName: tool.integrationName,
    inputKeys: Object.keys(input).sort(),
    output: null,
    approval: null,
    links: [],
    timings: { durationMs },
    requestId: idempotencyKey || null,
    error: null,
    ...overrides,
  }
}

function presentationFields(source: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {}
  for (const key of ['view', 'title', 'description', 'fallbackUrl', 'fallbackText', 'data']) {
    if (source[key] !== undefined) fields[key] = source[key]
  }
  return fields
}

function formatDirectActionErrorResult(
  mcpServer: McpServer,
  tool: McpServerTool,
  input: Record<string, unknown>,
  durationMs: number,
  idempotencyKey: string | null | undefined,
  message: string,
  code: string,
): McpToolResult {
  const envelope = directActionBaseEnvelope(tool, input, durationMs, idempotencyKey, {
    status: 'error',
    output: null,
    error: { code, message },
  })
  return withMcpAppPresentationMeta(mcpServer, {
    structuredContent: envelope,
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
    isError: true,
  }) as McpToolResult
}

function formatDirectActionResult(
  mcpServer: McpServer,
  tool: McpServerTool,
  input: Record<string, unknown>,
  output: unknown,
  durationMs: number,
  idempotencyKey: string | null | undefined,
): McpToolResult {
  const image = screenshotEnvelope(output)
  const dynamicDashboard = isDynamicDashboardEnvelope(output) ? output : null
  const presentation = buildLinkPresentationFromOutput(output)
  const outputForEnvelope = image ? image.metadata : output
  const envelope = directActionBaseEnvelope(tool, input, durationMs, idempotencyKey, {
    output: outputForEnvelope,
    links: presentation?.links || [],
    ...(presentation ? presentationFields(presentation) : {}),
    ...(dynamicDashboard ? { view: DYNAMIC_DASHBOARD_VIEW } : {}),
  })
  const content: McpToolResult['content'] = image
    ? [
        { type: 'image', data: image.imageContent, mimeType: image.mimeType },
        { type: 'text', text: JSON.stringify(envelope, null, 2) },
      ]
    : [{ type: 'text', text: JSON.stringify(envelope, null, 2) }]
  return withMcpAppPresentationMeta(mcpServer, {
    structuredContent: envelope,
    content,
    _meta: dynamicDashboard ? dynamicDashboardPresentationMeta() : undefined,
  }) as McpToolResult
}

function formatDirectActionApprovalResult(
  mcpServer: McpServer,
  tool: McpServerTool,
  input: Record<string, unknown>,
  approvalResponse: McpToolResult,
  durationMs: number,
  idempotencyKey: string | null | undefined,
): McpToolResult {
  const structured = isRecord(approvalResponse.structuredContent) ? approvalResponse.structuredContent : {}
  const approval = isRecord(structured.approval) ? structured.approval : null
  const retry = approval && isRecord(approval.retry) ? approval.retry : null
  const envelope = directActionBaseEnvelope(tool, input, durationMs, idempotencyKey || (typeof retry?.idempotencyKey === 'string' ? retry.idempotencyKey : null), {
    status: typeof structured.status === 'string' ? structured.status : 'approval_required',
    approval,
    approvals: Array.isArray(structured.approvals) ? structured.approvals : undefined,
    approvalGroup: structured.approvalGroup,
    approval_url: structured.approval_url,
    continue_with: structured.continue_with,
    continuation: structured.continuation,
    message: structured.message,
    output: null,
    links: Array.isArray(structured.links) ? structured.links : [],
    ...presentationFields(structured),
  })
  return withMcpAppPresentationMeta(mcpServer, {
    ...approvalResponse,
    structuredContent: envelope,
    content: [{ type: 'text', text: JSON.stringify(envelope, null, 2) }],
  }) as McpToolResult
}

function resultHasPresentation(result: unknown): result is McpToolResult {
  return !!(
    result
    && typeof result === 'object'
    && (result as { structuredContent?: { view?: unknown } }).structuredContent
    && typeof (result as { structuredContent?: { view?: unknown } }).structuredContent?.view === 'string'
  )
}

export function withMcpAppPresentationMeta(mcpServer: McpServer, result: unknown): unknown {
  if (!isMcpAppEnabled(mcpServer) || !resultHasPresentation(result)) return result
  const view = (result.structuredContent as { view?: unknown }).view
  if (view === DYNAMIC_DASHBOARD_VIEW) return result
  return {
    ...result,
    _meta: {
      ...(result._meta || {}),
      ...connectorPresentationMeta(),
    },
  }
}

function screenshotEnvelope(output: unknown): { imageContent: string; mimeType: string; metadata: Record<string, unknown> } | null {
  if (!output || typeof output !== 'object') return null
  const value = output as Record<string, unknown>
  const imageContent = typeof value.imageContent === 'string'
    ? value.imageContent
    : (typeof value.base64 === 'string' ? value.base64 : undefined)
  if (!imageContent) return null
  const mimeType = typeof value.mimeType === 'string'
    ? value.mimeType
    : (typeof value.contentType === 'string' ? value.contentType : 'image/jpeg')
  return {
    imageContent,
    mimeType,
    metadata: {
      ...value,
      mimeType,
      imageContent: '[base64 image omitted from text; delivered as MCP image content]',
    },
  }
}

export function formatIntegrationToolResult(mcpServer: McpServer, output: unknown): McpToolResult {
  const image = screenshotEnvelope(output)
  if (image) {
    return {
      structuredContent: image.metadata,
      content: [
        { type: 'image', data: image.imageContent, mimeType: image.mimeType },
        { type: 'text', text: JSON.stringify(image.metadata, null, 2) },
      ],
    }
  }

  if (isDynamicDashboardEnvelope(output)) {
    return {
      structuredContent: { ...output, view: DYNAMIC_DASHBOARD_VIEW },
      content: [{ type: 'text', text: formatDashboardText(output) }],
      _meta: dynamicDashboardPresentationMeta(),
    }
  }

  const presentation = buildLinkPresentationFromOutput(output)
  if (!presentation) {
    return { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] }
  }
  return withMcpAppPresentationMeta(mcpServer, {
    structuredContent: presentation,
    content: [{ type: 'text', text: formatLinksText(presentation) }],
  }) as McpToolResult
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
