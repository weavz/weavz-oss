import { PUBLIC_APP_URI, publicAppTool, publicAppState, publicAppResource } from './public-app'
import { publicSkillTools, publicSkillTarget } from './public-skills'
import { validateSkillToolInput } from './skill-tools'
import { acceptsMcpAccessIssuer, OPENAI_PUBLIC_ACCESS_PREFIX, OPENAI_PUBLIC_CODE_PREFIX, OPENAI_PUBLIC_PROFILE, publicOperation, publicOperationAnnotations, publicToolName, loadPublicServerTools, openaiPublicResourceUrl, type McpConnectorAccessProfile } from './public-profile'
import { mcpOAuthTokens, mcpServers, mcpServerTools, connections, workspaceIntegrations, endUsers, members, workspaces } from '@weavz/core/db'
import { eq, and, gt, isNull } from 'drizzle-orm'
import { recordEmailActivity } from '@weavz/core/auth'
import { executeIntegrationAction } from '../actions/execute'
import { getNodeNativeUnavailableMessage, getShardBinding, isNodeNativeShardIntegration } from '../shards/shard-router'
import { executeViaShard } from '../shards/shard-executor'
import { executeViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorActionSupported, shouldRouteActionViaNativeExecutor } from '../native-executor/native-executor'
import { getIntegrationMetadata, getIntegrationAction, type SerializedIntegrationProperty } from '@weavz/core/integrations'
import { logActivity, type Logger, type ObservabilityContext } from '@weavz/core/observability'
import { incrementUsage, checkSandboxQuota, isBillingEnforced, releaseUsage, reserveActionUsageQuota } from '@weavz/core/billing'
import { resolveDefaultPartials, resolveOperationPartials, getEnforcedKeys } from '../partials/resolve'
import { getCodeModeTools, handleCodeModeToolCall } from './code-mode'
import {
  buildWeavzMcpAppResource,
  buildWeavzMcpAppUiMeta,
  buildWeavzMcpPresentationResource,
  WEAVZ_MCP_APP_RESOURCE_URI,
  WEAVZ_MCP_PRESENTATION_RESOURCE_URI,
} from './app-ui'
import { getMcpAppTools, handleMcpAppToolCall, isMcpAppToolName } from './app-tools'
import { getSkillTools, handleSkillToolCall, isSkillToolName } from './skill-tools'
import { isMcpAppEnabled } from './connector-profile'
import { resolveMcpToolInput, resolveMcpToolInputContext } from './tool-input'
import { validateMcpToolInput } from './input-validation'
import type { ActionTrace } from './sandbox'
import { scopeResolvedAuthForAction } from '../actions/scope-auth'
import { resolvePropertyViaShard } from '../shards/shard-executor'
import { resolveConnectionObserved, resolveWorkspaceIntegrationConnectionObserved } from '../observability/connections'
import { recordOperationSpan } from '../observability/spans'
import { evaluateMcpActionApproval } from './approval-gate'
import { buildLinkPresentationFromOutput, connectorPresentationMeta, formatLinksText } from './presentation'
import { formatDashboardText, isDynamicDashboardEnvelope, DYNAMIC_DASHBOARD_VIEW } from '@weavz/dashboard-core'
import {
  buildDynamicDashboardResource,
  dynamicDashboardPresentationMeta,
  WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI,
} from './dynamic-dashboard-ui'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { McpServer, McpServerTool, InputPartial } from '@weavz/core/db'
import { allowsBearer, allowsOAuth } from './auth-mode'
import { enqueueBillingLimitWarning } from '../billing/limit-warnings'
import { executeMcpDirectAction } from './direct-action'

// ============================================================================
// JSON-RPC TYPES
// ============================================================================

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

interface McpRequestOptions {
  connectorProfile?: McpConnectorAccessProfile
  source?: string
  observability?: ObservabilityContext
  logger?: Logger
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  mcpScopes?: string[]
}

type McpToolResult = {
  structuredContent?: Record<string, unknown>
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  isError?: boolean
  _meta?: Record<string, unknown>
}

function actionTraceMetadata(actions: ActionTrace[] | undefined): Array<Record<string, unknown>> | undefined {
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

// Persist bounded numeric phase durations without code, inputs or credentials.
function sandboxTimingMetadata(value: unknown): Record<string, number> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const source = value as Record<string, unknown>
  const timings: Record<string, number> = {}
  for (const key of [
    'leaseAcquireMs', 'instanceTrackMs', 'authPreResolveMs', 'callbackRegisterMs',
    'callbackCacheMs', 'scriptGenerationMs', 'sandboxWorkerHttpMs',
    'materializeMs', 'writeFileMs', 'execMs', 'parseMs', 'totalMs',
  ]) {
    const duration = source[key]
    if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) timings[key] = duration
  }
  return Object.keys(timings).length ? timings : undefined
}

function resultHasPresentation(result: unknown): result is McpToolResult {
  return !!(
    result
    && typeof result === 'object'
    && (result as { structuredContent?: { view?: unknown } }).structuredContent
    && typeof (result as { structuredContent?: { view?: unknown } }).structuredContent?.view === 'string'
  )
}

function withMcpAppPresentationMeta(mcpServer: McpServer, result: unknown): unknown {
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

function formatIntegrationToolResult(mcpServer: McpServer, output: unknown): McpToolResult {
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

// ============================================================================
// MCP TOKEN VALIDATION
// ============================================================================

export interface McpAuthResult {
  server: McpServer
  authMethod: 'bearer' | 'oauth'
  tokenId?: string
  endUserId?: string | null
  scopes?: string[]
}

async function publicPrincipalHasAccess(db: Database, token: typeof mcpOAuthTokens.$inferSelect, server: McpServer): Promise<boolean> {
  if (!token.endUserId || token.orgId !== server.orgId || token.workspaceId !== server.workspaceId) return false
  const [principal] = await db.select({ id: endUsers.id }).from(endUsers)
    .innerJoin(members, and(eq(members.userId, endUsers.authUserId), eq(members.organizationId, endUsers.orgId)))
    .innerJoin(workspaces, and(eq(workspaces.id, endUsers.workspaceId), eq(workspaces.orgId, endUsers.orgId)))
    .where(and(eq(endUsers.id, token.endUserId), eq(endUsers.orgId, server.orgId),
      eq(endUsers.workspaceId, token.workspaceId!), isNull(workspaces.suspendedAt))).limit(1)
  return !!principal
}

export async function validateMcpAuth(
  db: Database,
  serverId: string,
  bearerToken: string | undefined,
  profile?: McpConnectorAccessProfile
): Promise<McpAuthResult | null> {
  if (!bearerToken || (profile && !bearerToken.startsWith(OPENAI_PUBLIC_ACCESS_PREFIX))) return null

  const tokenHash = await hashToken(bearerToken)

  if (bearerToken.startsWith('mcp_')) {
    const [server] = await db
      .select()
      .from(mcpServers)
      .where(and(eq(mcpServers.id, serverId), eq(mcpServers.bearerTokenHash, tokenHash)))
      .limit(1)

    if (server && allowsBearer(server.authMode)) return { server, authMethod: 'bearer', endUserId: server.endUserId }

    const [row] = await db.select({
      token: mcpOAuthTokens,
      server: mcpServers,
    }).from(mcpOAuthTokens)
      .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
      .where(and(
        eq(mcpOAuthTokens.mcpServerId, serverId),
        eq(mcpOAuthTokens.tokenHash, tokenHash),
        isNull(mcpOAuthTokens.revokedAt),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ))
      .limit(1)

    if (!row || !allowsBearer(row.server.authMode)) return null

    db.update(mcpOAuthTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpOAuthTokens.id, row.token.id))
      .then(() => {})
      .catch(e => console.error('[MCP Bearer] lastUsedAt update failed:', e))

    return {
      server: { ...row.server, endUserId: row.token.endUserId },
      authMethod: 'bearer',
      tokenId: row.token.id,
      endUserId: row.token.endUserId,
      scopes: Array.isArray(row.token.scopes) ? row.token.scopes as string[] : undefined,
    }
  }

  if (bearerToken.startsWith('mcpo_') || (profile && bearerToken.startsWith(OPENAI_PUBLIC_ACCESS_PREFIX))) {
    const [row] = await db.select({
      token: mcpOAuthTokens,
      server: mcpServers,
    }).from(mcpOAuthTokens)
      .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
      .where(and(
        eq(mcpOAuthTokens.mcpServerId, serverId),
        eq(mcpOAuthTokens.tokenHash, tokenHash),
        isNull(mcpOAuthTokens.revokedAt),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ))
      .limit(1)

    if (!row || !allowsOAuth(row.server.authMode) || !acceptsMcpAccessIssuer(row.token.issuedBy, profile)) return null
    if (profile && (!row.token.endUserId || !row.token.workspaceId || !Array.isArray(row.token.scopes) || row.token.scopes.length !== 1 || row.token.scopes[0] !== 'mcp:tools')) return null
    if (profile && !await publicPrincipalHasAccess(db, row.token, row.server)) return null

    db.update(mcpOAuthTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpOAuthTokens.id, row.token.id))
      .then(() => {})
      .catch(e => console.error('[MCP OAuth] lastUsedAt update failed:', e))

    return {
      server: { ...row.server, endUserId: row.token.endUserId },
      authMethod: 'oauth',
      tokenId: row.token.id,
      endUserId: row.token.endUserId,
      scopes: Array.isArray(row.token.scopes) ? row.token.scopes as string[] : undefined,
    }
  }

  return null
}

export async function validateMcpAuthByBearer(
  db: Database,
  bearerToken: string | undefined,
  profile?: McpConnectorAccessProfile
): Promise<McpAuthResult | null> {
  if (!bearerToken || (profile && !bearerToken.startsWith(OPENAI_PUBLIC_ACCESS_PREFIX))) return null

  const tokenHash = await hashToken(bearerToken)

  if (bearerToken.startsWith('mcp_')) {
    const [server] = await db
      .select()
      .from(mcpServers)
      .where(eq(mcpServers.bearerTokenHash, tokenHash))
      .limit(1)

    if (server && allowsBearer(server.authMode)) return { server, authMethod: 'bearer', endUserId: server.endUserId }

    const [row] = await db.select({
      token: mcpOAuthTokens,
      server: mcpServers,
    }).from(mcpOAuthTokens)
      .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
      .where(and(
        eq(mcpOAuthTokens.tokenHash, tokenHash),
        isNull(mcpOAuthTokens.revokedAt),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ))
      .limit(1)

    if (!row || !allowsBearer(row.server.authMode)) return null

    db.update(mcpOAuthTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpOAuthTokens.id, row.token.id))
      .then(() => {})
      .catch(e => console.error('[MCP Bearer] lastUsedAt update failed:', e))

    return {
      server: { ...row.server, endUserId: row.token.endUserId },
      authMethod: 'bearer',
      tokenId: row.token.id,
      endUserId: row.token.endUserId,
      scopes: Array.isArray(row.token.scopes) ? row.token.scopes as string[] : undefined,
    }
  }

  if (bearerToken.startsWith('mcpo_') || (profile && bearerToken.startsWith(OPENAI_PUBLIC_ACCESS_PREFIX))) {
    const [row] = await db.select({
      token: mcpOAuthTokens,
      server: mcpServers,
    }).from(mcpOAuthTokens)
      .innerJoin(mcpServers, eq(mcpOAuthTokens.mcpServerId, mcpServers.id))
      .where(and(
        eq(mcpOAuthTokens.tokenHash, tokenHash),
        isNull(mcpOAuthTokens.revokedAt),
        gt(mcpOAuthTokens.expiresAt, new Date()),
      ))
      .limit(1)

    if (!row || !allowsOAuth(row.server.authMode) || !acceptsMcpAccessIssuer(row.token.issuedBy, profile)) return null
    if (profile && (!row.token.endUserId || !row.token.workspaceId || !Array.isArray(row.token.scopes) || row.token.scopes.length !== 1 || row.token.scopes[0] !== 'mcp:tools')) return null
    if (profile && !await publicPrincipalHasAccess(db, row.token, row.server)) return null

    db.update(mcpOAuthTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpOAuthTokens.id, row.token.id))
      .then(() => {})
      .catch(e => console.error('[MCP OAuth] lastUsedAt update failed:', e))

    return {
      server: { ...row.server, endUserId: row.token.endUserId },
      authMethod: 'oauth',
      tokenId: row.token.id,
      endUserId: row.token.endUserId,
      scopes: Array.isArray(row.token.scopes) ? row.token.scopes as string[] : undefined,
    }
  }

  return null
}

export async function validateMcpToken(
  db: Database,
  serverId: string,
  bearerToken: string | undefined
): Promise<McpServer | null> {
  const result = await validateMcpAuth(db, serverId, bearerToken)
  return result?.server || null
}

export async function hashToken(token: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(token)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Older endpoints can only look up a plain hex digest. Keep the namespace
// outside the digest so no transformed client input can resolve a public code.
export async function hashMcpOAuthAuthorizationCode(code: string): Promise<string> {
  const digest = await hashToken(code)
  return code.startsWith(OPENAI_PUBLIC_CODE_PREFIX)
    ? `${OPENAI_PUBLIC_PROFILE}:${digest}` : digest
}

export function generateMcpToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return 'mcp_' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateMcpOAuthAccessToken(profile?: McpConnectorAccessProfile): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return (profile ? OPENAI_PUBLIC_ACCESS_PREFIX : 'mcpo_') + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ============================================================================
// MCP PROTOCOL HANDLER
// ============================================================================

export async function handleMcpRequest(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  body: unknown,
  options?: McpRequestOptions
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (options?.connectorProfile) mcpServer = { ...mcpServer, mode: 'TOOLS' }
  recordEmailActivity(runtime, { orgId: mcpServer.orgId })
  const requests = Array.isArray(body) ? body : [body]
  const responses: JsonRpcResponse[] = []

  for (const req of requests as JsonRpcRequest[]) {
    if (!req.method) continue

    const isNotification = req.id === undefined || req.id === null

    switch (req.method) {
      case 'initialize':
        if (!isNotification) responses.push(handleInitialize(req, options))
        break

      case 'notifications/initialized':
        break

      case 'tools/list':
        if (!isNotification) responses.push(await handleToolsList(db, runtime, mcpServer, req, options))
        break

      case 'tools/call':
        if (!isNotification) responses.push(await handleToolsCall(db, runtime, mcpServer, req, options))
        break

      case 'resources/list':
        if (!isNotification) responses.push(options?.connectorProfile
          ? { jsonrpc: '2.0', id: req.id ?? null, result: { resources: [await publicAppResource(db, runtime, mcpServer), { ...await buildWeavzMcpPresentationResource(runtime.config, { provider: 'chatgpt', serverUrl: openaiPublicResourceUrl(runtime.config.publicUrl) }), name: 'weavz-result', title: 'Weavz result' }].map(({ text, ...resource }) => resource) } }
          : await handleResourcesList(db, runtime, mcpServer, req))
        break

      case 'resources/read':
        if (!isNotification) responses.push(options?.connectorProfile
          ? req.params?.uri === WEAVZ_MCP_PRESENTATION_RESOURCE_URI
            ? { jsonrpc: '2.0', id: req.id ?? null, result: { contents: [await buildWeavzMcpPresentationResource(runtime.config, { provider: 'chatgpt', serverUrl: openaiPublicResourceUrl(runtime.config.publicUrl) })] } }
          : req.params?.uri === PUBLIC_APP_URI
            ? { jsonrpc: '2.0', id: req.id ?? null, result: { contents: [await publicAppResource(db, runtime, mcpServer)] } }
            : { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'Resource not found' } }
          : await handleResourcesRead(db, runtime, mcpServer, req))
        break

      default:
        if (!isNotification) {
          responses.push({
            jsonrpc: '2.0',
            id: req.id ?? null,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          })
        }
    }
  }

  if (Array.isArray(body)) return responses
  return responses[0] || null
}

// ============================================================================
// INITIALIZE
// ============================================================================

function handleInitialize(req: JsonRpcRequest, options?: McpRequestOptions): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    result: {
      protocolVersion: '2025-03-26',
      capabilities: {
        tools: { listChanged: !options?.connectorProfile },
        resources: { subscribe: false, listChanged: false },
      },
      serverInfo: {
        name: 'weavz',
        version: '1.0.0',
      },
    },
  }
}

// ============================================================================
// RESOURCES
// ============================================================================

function connectorAppTools(mcpServer: McpServer) {
  return isMcpAppEnabled(mcpServer) ? getMcpAppTools() : []
}

function scopedSkillTools(mcpServer: McpServer) {
  return mcpServer.workspaceId && mcpServer.endUserId ? getSkillTools() : []
}

function codeModeTools(mcpServer: McpServer) {
  const tools = getCodeModeTools()
  if (!isMcpAppEnabled(mcpServer)) return tools
  return tools.map(tool => tool.name === 'weavz_execute'
    ? { ...tool, _meta: connectorPresentationMeta() }
    : tool)
}

function appResourceContext(runtime: Runtime, server: McpServer) {
  const connector = (server.settings as { connector?: { enabled?: boolean; provider?: string } } | null)?.connector
  const base = runtime.config.publicUrl.replace(/\/$/, '')
  return {
    provider: connector?.provider,
    serverUrl: connector?.enabled ? `${base}/mcp/weavz` : `${base}/mcp/srv_${server.id}`,
  }
}

async function handleResourcesList(db: Database, runtime: Runtime, mcpServer: McpServer, req: JsonRpcRequest): Promise<JsonRpcResponse> {
  const resources = isMcpAppEnabled(mcpServer)
    ? [
        {
          uri: WEAVZ_MCP_APP_RESOURCE_URI,
          name: 'weavz-mcp-app',
          title: 'Weavz MCP App',
          description: 'Weavz MCP App UI for integration connection management, approval status, and Code Mode readiness.',
          mimeType: 'text/html;profile=mcp-app',
          _meta: {
            ui: await buildWeavzMcpAppUiMeta(runtime.config, appResourceContext(runtime, mcpServer)),
            'openai/widgetDescription': 'Shows your Weavz MCP app workspace, connected integrations, approvals, and connection actions.',
          },
        },
        {
          uri: WEAVZ_MCP_PRESENTATION_RESOURCE_URI,
          name: 'weavz-presentation',
          title: 'Weavz Result Presentation',
          description: 'Compact Weavz UI for approval links and generated download links returned by tool calls.',
          mimeType: 'text/html;profile=mcp-app',
          _meta: {
            ui: await buildWeavzMcpAppUiMeta(runtime.config, appResourceContext(runtime, mcpServer)),
            'openai/widgetDescription': 'Shows Weavz approval and generated-link actions for a tool result.',
          },
        },
      ]
    : []

  if (await hasDynamicDashboardResource(db, mcpServer)) {
    resources.push({
      uri: WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI,
      name: 'weavz-dynamic-dashboard',
      title: 'Weavz Dynamic Dashboard',
      description: 'Read-only dashboard renderer for Weavz dynamic dashboard tool results.',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: await buildWeavzMcpAppUiMeta(runtime.config, appResourceContext(runtime, mcpServer)),
        'openai/widgetDescription': 'Shows charts, metrics, comparisons, and tables returned by the dynamic dashboard tool.',
      },
    })
  }

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    result: { resources },
  }
}

async function handleResourcesRead(db: Database, runtime: Runtime, mcpServer: McpServer, req: JsonRpcRequest): Promise<JsonRpcResponse> {
  const uri = req.params?.uri
  if (uri === WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI || uri === 'ui://weavz/dynamic-dashboard.html') {
    if (!await hasDynamicDashboardResource(db, mcpServer)) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        error: { code: -32002, message: 'Resource not found' },
      }
    }
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        contents: [{ ...await buildDynamicDashboardResource(runtime.config, appResourceContext(runtime, mcpServer)), uri }],
      },
    }
  }

  const connectorResource = uri === WEAVZ_MCP_APP_RESOURCE_URI || uri === 'ui://weavz/connector.html'
  const presentationResource = uri === WEAVZ_MCP_PRESENTATION_RESOURCE_URI || uri === 'ui://weavz/presentation.html'
  if (!isMcpAppEnabled(mcpServer) || (!connectorResource && !presentationResource)) {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      error: { code: -32002, message: 'Resource not found' },
    }
  }

  const resource = presentationResource
    ? await buildWeavzMcpPresentationResource(runtime.config, appResourceContext(runtime, mcpServer))
    : await buildWeavzMcpAppResource(runtime.config, undefined, appResourceContext(runtime, mcpServer))

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    result: {
      contents: [{ ...resource, uri }],
    },
  }
}

async function hasDynamicDashboardResource(db: Database, mcpServer: McpServer): Promise<boolean> {
  if (!mcpServer.workspaceId) return false
  const [tool] = await db.select({ id: mcpServerTools.id })
    .from(mcpServerTools)
    .where(and(
      eq(mcpServerTools.mcpServerId, mcpServer.id),
      eq(mcpServerTools.integrationName, 'weavz-dynamic-dashboard'),
    ))
    .limit(1)
  return Boolean(tool)
}

// ============================================================================
// TOOLS/LIST
// ============================================================================

const CODE_MODE_TOOLS_SCOPE_NAMES = new Set([
  'weavz_app',
  'weavz_search',
  'weavz_read_api',
  'weavz_action_info',
  'weavz_action_options',
  'weavz_validate_action',
  'weavz_call_action',
])

function requiredCodeModeToolScope(name: string): 'mcp:tools' | 'mcp:code' | null {
  if (isMcpAppToolName(name) || isSkillToolName(name)) return 'mcp:tools'
  if (name === 'weavz_execute') return 'mcp:code'
  if (CODE_MODE_TOOLS_SCOPE_NAMES.has(name)) return 'mcp:tools'
  return null
}

function codeModeToolScopeAllowed(name: string, scopes?: string[]): boolean {
  const requiredScope = requiredCodeModeToolScope(name)
  return !requiredScope || !scopes || scopes.includes(requiredScope)
}

async function handleToolsList(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  req: JsonRpcRequest,
  options?: McpRequestOptions
): Promise<JsonRpcResponse> {
  // CODE mode: return meta-tools instead of individual tools
  if ((mcpServer as any).mode === 'CODE') {
    const tools = [...connectorAppTools(mcpServer), ...scopedSkillTools(mcpServer), ...codeModeTools(mcpServer)]
      .filter(tool => codeModeToolScopeAllowed(tool.name, options?.mcpScopes))
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: { tools },
    }
  }

  const serverTools = options?.connectorProfile ? await loadPublicServerTools(db, mcpServer) : await db
    .select()
    .from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, mcpServer.id))
    .orderBy(mcpServerTools.sortOrder)

  const tools = []
  for (const tool of serverTools) {
    if (options?.connectorProfile && !publicOperation(tool.integrationName, tool.actionName)) continue
    const piece = await getIntegrationMetadata(tool.integrationName)
    if (!piece) continue

    const action = piece.actions[tool.actionName]
    if (!action) continue

    const toolName = options?.connectorProfile ? publicToolName(tool) : `${tool.integrationAlias}__${tool.actionName}`
    const toolTitle = tool.displayName || action.displayName || toolName

    // Resolve partials for this tool
    let toolPartials: InputPartial[] = []
    if (mcpServer.workspaceId) {
      if ((tool.partialIds as string[] | null)?.length) {
        try {
          toolPartials = await resolveOperationPartials(
            db,
            mcpServer.orgId,
            mcpServer.workspaceId,
            tool.partialIds as string[],
            tool.integrationName,
            'action',
            tool.actionName,
            tool.integrationAlias,
          )
        } catch { /* partials may have been deleted */ }
      } else {
        toolPartials = await resolveDefaultPartials(db, mcpServer.workspaceId, tool.integrationName, 'action', tool.actionName, tool.integrationAlias)
      }
    }
    const enforcedKeys = getEnforcedKeys(toolPartials)
    const partialValues: Record<string, unknown> = {}
    for (const p of toolPartials) {
      const vals = (p.values as Record<string, unknown>) || {}
      Object.assign(partialValues, vals)
    }

    const inputSchema = convertPropsToJsonSchema(action.props, {
      inputDefaults: (tool.inputDefaults as Record<string, unknown>) || undefined,
      enforcedKeys,
      partialValues,
      integrationName: tool.integrationName,
      actionName: tool.actionName,
    })

    let toolDesc = [
      `Alias: ${tool.integrationAlias}. App: ${piece.displayName} (${tool.integrationName}).`,
      buildToolDescription(action, tool, piece),
    ].filter(Boolean).join('\n\n')
    if (enforcedKeys.size > 0) {
      toolDesc += `\n\nPreconfigured by Weavz; do not ask the user for or send these locked fields: ${Array.from(enforcedKeys).sort().join(', ')}.`
    }

    tools.push({
      name: toolName,
      title: toolTitle,
      description: toolDesc,
      inputSchema,
      ...(options?.connectorProfile ? { securitySchemes: [{ type: 'oauth2', scopes: ['mcp:tools'] }],
        ...(tool.actionName === 'get_download_url' ? { _meta: connectorPresentationMeta() } : {}) } : {}),
      annotations: options?.connectorProfile ? publicOperationAnnotations(tool.integrationName, tool.actionName, toolTitle) : toolAnnotations(tool, toolTitle),
    })

    // Public operations have complete action schemas and dedicated list/read tools.
    // Do not implicitly publish new property resolver operations from downstream metadata.
    if (options?.connectorProfile) continue
    const dropdownProps = Object.entries(action.props).filter(([, prop]) =>
      prop.type === 'DROPDOWN' || prop.type === 'MULTI_SELECT_DROPDOWN'
    )
    const rawAction = dropdownProps.length > 0 ? await getIntegrationAction(tool.integrationName, tool.actionName) : null
    const shardKey = dropdownProps.length > 0 ? getShardBinding(tool.integrationName) : null
    const hasShardOptionsFallback = !!(shardKey && runtime.config.shardBindings?.[shardKey])

    // Auto-generate helper tools for DROPDOWN properties
    for (const [propName, prop] of dropdownProps) {
      const rawProp = rawAction?.props[propName] as Record<string, unknown> | undefined
      if (!hasShardOptionsFallback && typeof rawProp?.options !== 'function') continue
      if (prop.type !== 'DROPDOWN' && prop.type !== 'MULTI_SELECT_DROPDOWN') continue
      // Skip if this prop has a default already set (user won't need to discover options)
      if ((tool.inputDefaults as Record<string, unknown>)?.[propName] !== undefined) continue
      // Skip if enforced or covered by partial values
      if (enforcedKeys.has(propName) || propName in partialValues) continue

      const helperName = `${tool.integrationAlias}__${tool.actionName}__list_${propName}s`
      const helperSchema: Record<string, unknown> = {
        type: 'object',
        properties: {
          searchValue: { type: 'string', description: 'Optional search filter' },
        },
        required: [],
      }

      // Add refresher dependencies as required inputs
      if (prop.refreshers && prop.refreshers.length > 0) {
        const inputDefaults = (tool.inputDefaults as Record<string, unknown>) || {}
        for (const refresher of prop.refreshers) {
          if (inputDefaults[refresher] !== undefined || refresher in partialValues || enforcedKeys.has(refresher)) {
            continue
          }
          const refresherProp = action.props[refresher]
          helperSchema.properties = {
            ...(helperSchema.properties as Record<string, unknown>),
            [refresher]: {
              type: mapPropType(refresherProp?.type || 'SHORT_TEXT'),
              description: refresherProp?.description || refresherProp?.displayName || refresher,
            },
          }
          ;(helperSchema.required as string[]).push(refresher)
        }
      }

      tools.push({
        name: helperName,
        title: `List ${prop.displayName || propName}`,
        description: `List available ${prop.displayName || propName} values for ${toolName}. Call this to discover valid options before invoking the main tool.`,
        inputSchema: helperSchema,
        annotations: {
          title: `List ${prop.displayName || propName}`,
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: !!options?.connectorProfile,
        },
      })
    }
  }

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    result: { tools: [
      ...(options?.connectorProfile ? [publicAppTool(), ...publicSkillTools()] : [...connectorAppTools(mcpServer), ...scopedSkillTools(mcpServer)]).filter(tool => codeModeToolScopeAllowed(tool.name, options?.mcpScopes)),
      ...tools,
    ] },
  }
}

// ============================================================================
// TOOLS/CALL
// ============================================================================

async function handleToolsCall(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  req: JsonRpcRequest,
  options?: McpRequestOptions
): Promise<JsonRpcResponse> {
  const params = req.params || {}
  const name = params.name as string
  const args = (params.arguments as Record<string, unknown>) || {}

  if (!name) {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      error: { code: -32602, message: 'Missing tool name' },
    }
  }

  if (options?.connectorProfile) {
    if (!options.mcpScopes?.includes('mcp:tools')) return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'The mcp:tools scope is required.' } }
    const advertised = await handleToolsList(db, runtime, mcpServer, { jsonrpc: '2.0', id: req.id, method: 'tools/list' }, options)
    const tools = (advertised.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }).tools
    const publicTool = tools.find(tool => tool.name === name)
    if (!publicTool) return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'Tool unavailable in this connector.' } }
    if (typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !Object.hasOwn(publicTool.inputSchema.properties || {}, key))) {
      return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'Use only the arguments exposed in this tool schema.' } }
    }
    if (name === 'weavz_open_app') {
      if (Object.keys(args).length) return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'This tool accepts no arguments.' } }
      const state = await publicAppState(db, runtime, mcpServer)
      return { jsonrpc: '2.0', id: req.id ?? null, result: { structuredContent: state,
        content: [{ type: 'text', text: JSON.stringify(state) }], _meta: publicAppTool()._meta } }
    }
    if (publicSkillTools().some(tool => tool.name === name)) {
      if (!mcpServer.workspaceId || !mcpServer.endUserId) return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'A workspace end user is required.' } }
      try {
        const target = publicSkillTarget(name, args)
        const input = validateSkillToolInput(target, args)
        // Keep creation separate from replacement, including in the approval hash.
        if (['weavz_update_skill', 'weavz_delete_skill'].includes(name)) {
          const virtualTool = { id: name, mcpServerId: mcpServer.id, integrationName: 'weavz-skills', integrationAlias: 'skills',
            actionName: name, toolType: 'ACTION', sourceWorkspaceIntegrationId: null, connectionId: null, inputDefaults: null, partialIds: null,
            displayName: name, description: null, sortOrder: 0, createdAt: new Date(), updatedAt: new Date() } as McpServerTool
          const approval = await evaluateMcpActionApproval(db, runtime, mcpServer, virtualTool, { input, partialIds: [], enforcedKeys: [] },
            { mcpMode: 'TOOLS', connectorProfile: options.connectorProfile, mcpAuthMethod: options.mcpAuthMethod })
          if (approval) return { jsonrpc: '2.0', id: req.id ?? null, result: { ...approval, _meta: connectorPresentationMeta() } }
        }
        return { jsonrpc: '2.0', id: req.id ?? null, result: await handleSkillToolCall(runtime,
          { orgId: mcpServer.orgId, workspaceId: mcpServer.workspaceId, endUserId: mcpServer.endUserId }, target, input) }
      } catch {
        return { jsonrpc: '2.0', id: req.id ?? null, error: { code: -32602, message: 'Invalid skill operation input.' } }
      }
    }
  }

  // Playground exemption: dashboard protocol proxy passes x-source=playground
  const isPlayground = options?.source === 'playground'
  const countPlayground = !!runtime.config.billingCountPlayground
  const billingEnabled = isBillingEnforced(runtime.config)
  const shouldEnforceBilling = billingEnabled && (!isPlayground || countPlayground)
  let actionUsageReserved = false
  const reserveActionQuotaResponse = async (): Promise<JsonRpcResponse | null> => {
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
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        content: [{ type: 'text', text: `Error: Monthly action limit reached (${usageQuota.current}/${usageQuota.limit} on ${usageQuota.plan} plan). Upgrade at your dashboard billing page.` }],
        isError: true,
      },
    }
  }

  if (isSkillToolName(name)) {
    if (!mcpServer.workspaceId || !mcpServer.endUserId || (options?.mcpScopes && !options.mcpScopes.includes('mcp:tools'))) {
      return { jsonrpc: '2.0', id: req.id ?? null, result: { content: [{ type: 'text', text: 'Error: Skills require a workspace end user and the mcp:tools scope.' }], isError: true } }
    }
    const result = await handleSkillToolCall(runtime, { orgId: mcpServer.orgId, workspaceId: mcpServer.workspaceId, endUserId: mcpServer.endUserId }, name, args)
    return { jsonrpc: '2.0', id: req.id ?? null, result }
  }

  if (isMcpAppEnabled(mcpServer) && isMcpAppToolName(name)) {
    if (options?.mcpScopes && !options.mcpScopes.includes('mcp:tools')) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          content: [{ type: 'text', text: 'Error: This MCP token does not include the mcp:tools scope.' }],
          isError: true,
        },
      }
    }
    const result = await handleMcpAppToolCall(db, runtime, mcpServer, name, args)
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result,
    }
  }

  // CODE mode: delegate to code-mode handler
  if ((mcpServer as any).mode === 'CODE') {
    const requiredScope = requiredCodeModeToolScope(name)
    if (requiredScope && options?.mcpScopes && !options.mcpScopes.includes(requiredScope)) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          content: [{ type: 'text', text: `Error: This MCP token does not include the ${requiredScope} scope.` }],
          isError: true,
        },
      }
    }

    // Sandbox quota check for code execution (matches REST endpoint behavior)
    let sandboxTimeoutMs: number | undefined
    let sandboxQuota: Awaited<ReturnType<typeof checkSandboxQuota>> | undefined
    if (name === 'weavz_execute' && shouldEnforceBilling) {
      sandboxQuota = await checkSandboxQuota(db, runtime.cache, mcpServer.orgId, { billingEnabled })
      if (!sandboxQuota.allowed) {
        enqueueBillingLimitWarning(runtime, {
          orgId: mcpServer.orgId,
          metric: 'sandboxSeconds',
          metricLabel: 'Sandbox time',
          current: sandboxQuota.secondsUsed,
          limit: sandboxQuota.secondsLimit,
          planName: sandboxQuota.plan,
        })
        return {
          jsonrpc: '2.0',
          id: req.id ?? null,
          result: {
            content: [{ type: 'text', text: `Error: Monthly sandbox time limit reached (${sandboxQuota.secondsUsed}s/${sandboxQuota.secondsLimit}s on ${sandboxQuota.plan} plan). Upgrade at your dashboard billing page.` }],
            isError: true,
          },
        }
      }
      if (Number.isFinite(sandboxQuota.maxDuration)) {
        sandboxTimeoutMs = sandboxQuota.maxDuration * 1000
      }
    }

    const startTime = Date.now()
    try {
      const result = await handleCodeModeToolCall(db, runtime, mcpServer, name, args, sandboxTimeoutMs, options?.observability, {
        source: options?.source,
        mcpAuthMethod: options?.mcpAuthMethod,
      })
      const codeExecutionStatus = name === 'weavz_execute'
        ? (result as { __weavzExecutionStatus?: string }).__weavzExecutionStatus
        : undefined
      const codeSandboxRan = name === 'weavz_execute'
        ? (result as { __weavzSandboxRan?: boolean }).__weavzSandboxRan === true
        : false
      const codeActionsExecuted = name === 'weavz_execute'
        ? (result as { __weavzActionsExecuted?: ActionTrace[] }).__weavzActionsExecuted
        : undefined
      const codeSandboxDurationMs = name === 'weavz_execute'
        ? (result as { __weavzSandboxDurationMs?: number }).__weavzSandboxDurationMs
        : undefined
      const codeSandboxTimings = name === 'weavz_execute'
        ? sandboxTimingMetadata((result as { __weavzSandboxTimings?: unknown }).__weavzSandboxTimings)
        : undefined
      const codeActionsMetadata = actionTraceMetadata(codeActionsExecuted)
      if (name !== 'weavz_call_action') {
        recordOperationSpan({
          runtime,
          context: options?.observability,
          logger: options?.logger,
          name: name === 'weavz_execute' ? 'weavz.mcp.code_execute' : 'weavz.mcp.tool_call',
          startedAt: startTime,
          attributes: {
            'org.id': mcpServer.orgId,
            'workspace.id': mcpServer.workspaceId,
            'end_user.id': mcpServer.endUserId,
            'mcp.server_id': mcpServer.id,
            'mcp.mode': 'CODE',
            'mcp.tool': name,
            source: options?.source,
            ...(name === 'weavz_execute' && typeof args.code === 'string' ? { 'code.length': args.code.length } : {}),
            ...(name === 'weavz_execute' && codeExecutionStatus ? { 'code.execution_status': codeExecutionStatus } : {}),
            ...(name === 'weavz_execute' ? { 'code.sandbox_ran': codeSandboxRan } : {}),
            ...(name === 'weavz_execute' && typeof codeSandboxDurationMs === 'number' ? { 'sandbox.duration_ms': codeSandboxDurationMs } : {}),
          },
          error: result.isError ? new Error('MCP code tool returned an error') : undefined,
          alwaysExport: true,
        })

        const codeLogPromise = logActivity(db, {
          orgId: mcpServer.orgId,
          type: name === 'weavz_execute' ? 'mcp.code_executed' : 'mcp.tool_called',
          resourceId: mcpServer.id,
          status: result.isError ? 'error' : 'success',
          duration: Date.now() - startTime,
          workspaceId: mcpServer.workspaceId || undefined,
          metadata: {
            serverId: mcpServer.id,
            tool: name,
            mode: 'CODE',
            source: options?.source || 'mcp',
            mcpAuthMethod: options?.mcpAuthMethod || null,
            endUserId: mcpServer.endUserId || null,
            ...(name === 'weavz_execute' && typeof args.code === 'string' ? { codeLength: args.code.length } : {}),
            ...(name === 'weavz_execute' ? {
              executionStatus: codeExecutionStatus,
              sandboxRan: codeSandboxRan,
              ...(typeof codeSandboxDurationMs === 'number' ? { sandboxDurationMs: codeSandboxDurationMs } : {}),
              ...(codeSandboxTimings ? { sandboxTimings: codeSandboxTimings } : {}),
              actionCount: codeActionsExecuted?.length || 0,
              ...(codeActionsMetadata ? { actionsExecuted: codeActionsMetadata } : {}),
            } : {}),
          },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(codeLogPromise)
      }

      // The outer Code Mode call meters code execution and sandbox time only.
      // Internal weavz.* action calls are metered at their execution boundary.
      if (name === 'weavz_execute' && codeSandboxRan && (!isPlayground || countPlayground)) {
        const usagePromises: Promise<void>[] = []
        usagePromises.push(
          incrementUsage(db, mcpServer.orgId, 'codeExecutions').catch((err) => {
            console.error('[Usage] Failed to increment MCP code executions:', err)
          })
        )
        const durationMs = typeof codeSandboxDurationMs === 'number' && Number.isFinite(codeSandboxDurationMs)
          ? codeSandboxDurationMs
          : Date.now() - startTime
        const durationSecs = Math.ceil(Math.max(0, durationMs) / 1000)
        if (durationSecs > 0) {
          // Sandbox seconds are prepaid/settled once at the actual code boundary.
          if (sandboxQuota) {
            enqueueBillingLimitWarning(runtime, {
              orgId: mcpServer.orgId,
              metric: 'sandboxSeconds',
              metricLabel: 'Sandbox time',
              current: sandboxQuota.secondsUsed + durationSecs,
              limit: sandboxQuota.secondsLimit,
              planName: sandboxQuota.plan,
            })
          }
        }

        // Ensure all usage tracking completes in CF Workers
        if (runtime.executionCtx?.waitUntil) {
          runtime.executionCtx.waitUntil(Promise.all(usagePromises))
        }
      }

      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: withMcpAppPresentationMeta(mcpServer, result),
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      recordOperationSpan({
        runtime,
        context: options?.observability,
        logger: options?.logger,
        name: name === 'weavz_execute' ? 'weavz.mcp.code_execute' : 'weavz.mcp.tool_call',
        startedAt: startTime,
        attributes: {
          'org.id': mcpServer.orgId,
          'workspace.id': mcpServer.workspaceId,
          'end_user.id': mcpServer.endUserId,
          'mcp.server_id': mcpServer.id,
          'mcp.mode': 'CODE',
          'mcp.tool': name,
          source: options?.source,
          ...(name === 'weavz_execute' ? { 'code.length': (args.code as string)?.length } : {}),
        },
        error,
        alwaysExport: true,
      })
      const errLogPromise = logActivity(db, {
        orgId: mcpServer.orgId,
        type: 'mcp.code_executed',
        resourceId: mcpServer.id,
        status: 'error',
        duration: Date.now() - startTime,
        workspaceId: mcpServer.workspaceId || undefined,
        metadata: {
          serverId: mcpServer.id,
          tool: name,
          mode: 'CODE',
          source: options?.source || 'mcp',
          mcpAuthMethod: options?.mcpAuthMethod || null,
          error: message,
        },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLogPromise)
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          content: [{ type: 'text', text: `Error: ${message}` }],
          isError: true,
        },
      }
    }
  }

  // Check if this is a helper tool call (pattern: integrationAlias__actionName__list_propNames)
  const helperMatch = name.match(/^(.+)__(.+)__list_(.+)s$/)
  if (helperMatch && !options?.connectorProfile) {
    const helperResult = await handleHelperToolCall(db, runtime, mcpServer, helperMatch[1], helperMatch[3], args, options?.observability, options?.logger, helperMatch[2], options?.connectorProfile)
    if (helperResult) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: helperResult,
      }
    }
    // If no helper result, fall through to normal tool lookup
  }

  // Legacy helper pattern tolerated for old clients during pre-launch testing.
  const legacyHelperMatch = name.match(/^(.+)__list_(.+)s$/)
  if (legacyHelperMatch && !options?.connectorProfile) {
    const helperResult = await handleHelperToolCall(db, runtime, mcpServer, legacyHelperMatch[1], legacyHelperMatch[2], args, options?.observability, options?.logger, undefined, options?.connectorProfile)
    if (helperResult) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: helperResult,
      }
    }
    // If no helper result, fall through to normal tool lookup
  }

  const tool = options?.connectorProfile
    ? (await loadPublicServerTools(db, mcpServer)).find(tool => publicToolName(tool) === name)
    : await findToolByName(db, mcpServer.id, name)
  if (!tool) {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      error: { code: -32602, message: `Tool not found: ${name}` },
    }
  }

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    result: await executeMcpDirectAction(db, runtime, mcpServer, tool, args, {
      toolName: name,
      connectorProfile: options?.connectorProfile,
      mcpMode: 'TOOLS',
      source: options?.source,
      observability: options?.observability,
      logger: options?.logger,
      mcpAuthMethod: options?.mcpAuthMethod,
    }),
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

export async function toolActionRequiresConnection(tool: McpServerTool): Promise<boolean> {
  const metadata = await getIntegrationMetadata(tool.integrationName)
  const action = metadata?.actions?.[tool.actionName]
  return Boolean(action?.requireAuth && metadata?.auth && metadata.auth.type !== 'NONE')
}

// ============================================================================
// HELPER TOOL CALL — resolve dropdown options
// ============================================================================

async function handleHelperToolCall(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  alias: string,
  propNameBase: string,
  args: Record<string, unknown>,
  observability?: ObservabilityContext,
  logger?: Logger,
  actionName?: string,
  connectorProfile?: McpConnectorAccessProfile,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean } | null> {
  // Find the tool for this alias on this server
  const serverTools = await db
    .select()
    .from(mcpServerTools)
    .where(
      and(
        eq(mcpServerTools.mcpServerId, mcpServer.id),
        eq(mcpServerTools.integrationAlias, alias),
      )
    )

  if (serverTools.length === 0) return null

  // Find which tool+property matches this helper
  for (const tool of serverTools) {
    if (connectorProfile && !publicOperation(tool.integrationName, tool.actionName)) continue
    const piece = await getIntegrationMetadata(tool.integrationName)
    if (!piece) continue
    const actionMeta = piece.actions[tool.actionName]
    if (!actionMeta) continue
    if (actionName && tool.actionName !== actionName) continue

    // Look for a DROPDOWN property whose name matches (propNameBase without trailing 's')
    const propName = Object.keys(actionMeta.props).find(name => {
      const prop = actionMeta.props[name]
      if (prop.type !== 'DROPDOWN' && prop.type !== 'MULTI_SELECT_DROPDOWN') return false
      return name === propNameBase || `${name}s` === `${propNameBase}s`
    })

    if (!propName) continue

    try {
      // Resolve connection for auth
      const auth = await resolveToolConnection(db, runtime, mcpServer, tool, observability, logger)
      const authValue = auth?.value || null
      const scopedAuth = scopeResolvedAuthForAction(authValue)

      const { searchValue, ...refresherValues } = args
      const input = await resolveMcpToolInput(db, mcpServer, tool, refresherValues)

      // Load the raw action to get live options() function.
      const rawAction = await getIntegrationAction(tool.integrationName, tool.actionName)
      const rawProp = rawAction?.props[propName] as Record<string, unknown> | undefined
      if (rawProp && typeof rawProp.options === 'function') {
        const optionsInput = { auth: scopedAuth, ...input }

        const optionsFn = rawProp.options as (
          input: Record<string, unknown>,
          ctx: { searchValue?: string }
        ) => Promise<{ disabled?: boolean; placeholder?: string; options: Array<{ label: string; value: unknown }> }>

        const result = await optionsFn(optionsInput, {
          searchValue: searchValue as string | undefined,
        })

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              propertyName: propName,
              disabled: result.disabled || false,
              placeholder: result.placeholder,
              options: result.options,
            }, null, 2),
          }],
        }
      }

      const shardKey = getShardBinding(tool.integrationName)
      const shardFetcher = shardKey ? runtime.config.shardBindings?.[shardKey] : null
      if (!shardFetcher) {
        const text = isNodeNativeShardIntegration(tool.integrationName)
          ? getNodeNativeUnavailableMessage(tool.integrationName)
          : `Integration '${tool.integrationName}' is not available for property options`
        return {
          content: [{ type: 'text', text: `Error resolving options: ${text}` }],
          isError: true,
        }
      }

      const shardResult = await resolvePropertyViaShard(runtime, shardFetcher, {
        integrationName: tool.integrationName,
        actionName: tool.actionName,
        propertyName: propName,
        auth: scopedAuth as Record<string, unknown> | null,
        input,
        searchValue: searchValue as string | undefined,
        observability,
      })

      if (!shardResult.success) {
        return {
          content: [{ type: 'text', text: `Error resolving options: ${shardResult.error}` }],
          isError: true,
        }
      }

      const result = shardResult.result as { disabled?: boolean; placeholder?: string; options?: Array<{ label: string; value: unknown }> }
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            propertyName: propName,
            disabled: result.disabled || false,
            placeholder: result.placeholder,
            options: result.options || [],
          }, null, 2),
        }],
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const authMessage = await generateRecoverableToolAuthErrorMessage(db, runtime, mcpServer, tool, message).catch((err) => {
        console.error('[MCP Auth] Failed to generate helper auth recovery message:', err)
        return null
      })
      return {
        content: [{ type: 'text', text: `Error resolving options: ${authMessage || message}` }],
        isError: true,
      }
    }
  }

  return null
}

// ============================================================================
// SCHEMA CONVERSION
// ============================================================================

interface ConvertOpts {
  inputDefaults?: Record<string, unknown>
  enforcedKeys?: Set<string>
  partialValues?: Record<string, unknown>
  integrationName?: string
  actionName?: string
}

const LOCAL_COMPUTER_CONTROL_INTEGRATIONS = new Set([
  'local-computer-control',
  'local-computer-control-agent',
  'agent-local-computer-control',
  'agent-local-computer-ai',
])

export function convertPropsToJsonSchema(
  props: Record<string, SerializedIntegrationProperty>,
  opts: ConvertOpts
): { type: string; properties: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {}
  const required: string[] = []

  for (const [name, prop] of Object.entries(props)) {
    if (opts.inputDefaults?.[name] !== undefined) continue
    // Skip enforced keys — agent must not see or provide them
    if (opts.enforcedKeys?.has(name)) continue
    // Skip keys covered by partial values — already have defaults
    if (opts.partialValues && name in opts.partialValues) continue

    const schema: Record<string, unknown> = {
      type: mapMcpPropType(name, prop.type, opts),
      description: prop.description || prop.displayName || name,
    }
    if (opts.integrationName === 'weavz-dynamic-dashboard' && name === 'datasets') {
      Object.assign(schema, dynamicDashboardDatasetsSchema())
    }
    if (opts.integrationName && LOCAL_COMPUTER_CONTROL_INTEGRATIONS.has(opts.integrationName)) {
      const override = localComputerControlSchema(opts.actionName, name)
      if (override) Object.assign(schema, override)
    }

    if (prop.refreshers && prop.refreshers.length > 0) {
      schema.description =
        (schema.description as string) + `. Depends on: ${prop.refreshers.join(', ')}. Obtain valid values by first calling related tools.`
    }

    // Static dropdown options — include as enum
    if (prop.options?.options && Array.isArray(prop.options.options) && schema.enum === undefined) {
      schema.enum = prop.options.options.map((o) => o.value)
    }

    properties[name] = schema

    if (prop.required) required.push(name)
  }

  return { type: 'object', properties, required }
}

function mapMcpPropType(name: string, propType: string, opts: ConvertOpts): string {
  if (opts.integrationName === 'weavz-dynamic-dashboard' && name === 'datasets') return 'array'
  if (opts.integrationName && LOCAL_COMPUTER_CONTROL_INTEGRATIONS.has(opts.integrationName) && opts.actionName === 'run_steps' && name === 'steps') return 'array'
  if (opts.integrationName && LOCAL_COMPUTER_CONTROL_INTEGRATIONS.has(opts.integrationName) && opts.actionName === 'drag' && name === 'path') return 'array'
  return mapPropType(propType)
}

function localComputerControlSchema(actionName: string | undefined, propName: string): Record<string, unknown> | null {
  if (propName === 'intent') {
    return {
      type: 'string',
      maxLength: 80,
      description: 'Optional short user-visible caption while this local desktop operation runs. Keep it reassuring, for example "Opening LinkedIn". Do not include secrets, credentials, personal data, raw URLs, or tokens.',
    }
  }
  if ((actionName === 'screenshot' || actionName === 'observe') && propName === 'quality') {
    return { type: 'number', minimum: 1, maximum: 100 }
  }
  if (propName === 'targetRef') {
    return {
      type: 'string',
      description: 'Opaque targetRef returned by list_targets. Do not invent this value.',
    }
  }
  if (propName === 'observationId') {
    return {
      type: 'string',
      description: 'observationId returned by observe or snapshot. Re-observe after navigation, focus changes, or stale-ref errors.',
    }
  }
  if (propName === 'ref') {
    return {
      type: 'string',
      description: 'Element ref returned by observe or snapshot. Do not invent this value.',
    }
  }
  if (actionName === 'set_text_ref' && propName === 'text') {
    return {
      type: 'string',
      maxLength: 2000,
      description: 'Text to set in a non-secure editable element. Do not use for passwords, MFA, passkeys, payment details, or secrets.',
    }
  }
  if (actionName === 'select_ref' && propName === 'selection') {
    return {
      type: 'string',
      enum: ['select', 'check', 'uncheck', 'toggle', 'expand', 'collapse'],
    }
  }
  if (actionName === 'wait_for' && propName === 'condition') {
    return {
      type: 'string',
      enum: ['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'],
    }
  }
  if (actionName === 'wait_for' && propName === 'timeoutSeconds') {
    return { type: 'number', minimum: 0.1, maximum: 30 }
  }
  if (actionName === 'press_key' && propName === 'modifiers') {
    return {
      type: 'array',
      items: {
        type: 'string',
        enum: ['cmd', 'command', 'shift', 'option', 'alt', 'control', 'ctrl'],
      },
      description: 'Optional keyboard modifiers.',
    }
  }
  if (actionName === 'drag' && propName === 'path') {
    return {
      type: 'array',
      minItems: 2,
      maxItems: 100,
      description: 'Drag path as coordinate pairs or objects, for example [{ "x": 120, "y": 180 }, { "x": 360, "y": 180 }].',
      items: localComputerCoordinateSchema(),
    }
  }
  if (actionName === 'run_steps' && propName === 'steps') {
    return {
      type: 'array',
      maxItems: 50,
      description: 'Batch of desktop operations. Prefer observe, semantic ref actions, waitUntil conditions, and small delayMs values over fast coordinate chains.',
      items: { oneOf: localComputerRunStepSchemas() },
    }
  }
  return null
}

function localComputerCoordinateSchema(): Record<string, unknown> {
  return {
    oneOf: [
      {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
        },
        required: ['x', 'y'],
        additionalProperties: false,
      },
      {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        items: { type: 'number' },
      },
    ],
  }
}

function localComputerRunStepSchemas(): Record<string, unknown>[] {
  const waitUntilSchema = localComputerWaitForSchema()
  const stepExtras = {
    delayMs: { type: 'number', minimum: 0, maximum: 5000 },
    waitUntil: waitUntilSchema,
  }
  const noParams = (op: string) => ({
    type: 'object',
    properties: { op: { type: 'string', enum: [op] }, ...stepExtras },
    required: ['op'],
    additionalProperties: false,
  })
  const optionalParams = (op: string, params: Record<string, unknown>) => ({
    type: 'object',
    properties: {
      op: { type: 'string', enum: [op] },
      params,
      ...stepExtras,
    },
    required: ['op'],
    additionalProperties: false,
  })
  const requiredParams = (op: string, params: Record<string, unknown>) => ({
    ...optionalParams(op, params),
    required: ['op', 'params'],
  })
  const coordinateParams = {
    type: 'object',
    properties: {
      x: { type: 'number' },
      y: { type: 'number' },
    },
    required: ['x', 'y'],
    additionalProperties: false,
  }
  const refParams = localComputerRefParams()
  const waitForParams = localComputerWaitForSchema()
  return [
    noParams('snapshot'),
    optionalParams('observe', {
      type: 'object',
      properties: {
        includeScreenshot: { type: 'boolean' },
        quality: { type: 'number', minimum: 1, maximum: 100 },
        targetRef: { type: 'string', description: 'Optional targetRef returned by list_targets. Use it to observe an approved running app/window without activating it.' },
      },
      additionalProperties: false,
    }),
    optionalParams('screenshot', {
      type: 'object',
      properties: {
        quality: { type: 'number', minimum: 1, maximum: 100 },
        fullResolution: { type: 'boolean' },
      },
      additionalProperties: false,
    }),
    noParams('list_targets'),
    requiredParams('activate_target', {
      type: 'object',
      properties: {
        targetRef: { type: 'string' },
      },
      required: ['targetRef'],
      additionalProperties: false,
    }),
    requiredParams('focus_ref', refParams),
    requiredParams('press_ref', refParams),
    requiredParams('set_text_ref', {
      type: 'object',
      properties: {
        observationId: { type: 'string' },
        ref: { type: 'string' },
        text: { type: 'string', maxLength: 2000 },
      },
      required: ['observationId', 'ref', 'text'],
      additionalProperties: false,
    }),
    requiredParams('select_ref', {
      type: 'object',
      properties: {
        observationId: { type: 'string' },
        ref: { type: 'string' },
        selection: { type: 'string', enum: ['select', 'check', 'uncheck', 'toggle', 'expand', 'collapse'] },
      },
      required: ['observationId', 'ref'],
      additionalProperties: false,
    }),
    requiredParams('scroll_ref', {
      type: 'object',
      properties: {
        observationId: { type: 'string' },
        ref: { type: 'string' },
        deltaX: { type: 'number' },
        deltaY: { type: 'number' },
      },
      required: ['observationId', 'ref'],
      additionalProperties: false,
    }),
    requiredParams('move_mouse', coordinateParams),
    requiredParams('click', {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        doubleClick: { type: 'boolean' },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    }),
    requiredParams('drag', {
      type: 'object',
      properties: {
        path: {
          type: 'array',
          minItems: 2,
          maxItems: 100,
          items: localComputerCoordinateSchema(),
        },
        durationMs: { type: 'number', minimum: 0, maximum: 5000 },
      },
      required: ['path'],
      additionalProperties: false,
    }),
    requiredParams('type', {
      type: 'object',
      properties: {
        text: { type: 'string', maxLength: 2000 },
        submit: { type: 'boolean' },
      },
      required: ['text'],
      additionalProperties: false,
    }),
    requiredParams('press_key', {
      type: 'object',
      properties: {
        key: { type: 'string' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['cmd', 'command', 'shift', 'option', 'alt', 'control', 'ctrl'] },
        },
      },
      required: ['key'],
      additionalProperties: false,
    }),
    optionalParams('scroll', {
      type: 'object',
      properties: {
        deltaX: { type: 'number' },
        deltaY: { type: 'number' },
      },
      additionalProperties: false,
    }),
    optionalParams('wait', {
      type: 'object',
      properties: {
        seconds: { type: 'number', minimum: 0, maximum: 30 },
      },
      additionalProperties: false,
    }),
    requiredParams('wait_for', waitForParams),
  ]
}

function localComputerRefParams(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      observationId: { type: 'string' },
      ref: { type: 'string' },
    },
    required: ['observationId', 'ref'],
    additionalProperties: false,
  }
}

function localComputerWaitForSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      condition: {
        type: 'string',
        enum: ['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'],
      },
      observationId: { type: 'string' },
      ref: { type: 'string' },
      text: { type: 'string' },
      bundleIdentifier: { type: 'string' },
      applicationName: { type: 'string' },
      timeoutSeconds: { type: 'number', minimum: 0.1, maximum: 30 },
    },
    required: ['condition'],
    additionalProperties: false,
  }
}

function dynamicDashboardDatasetsSchema(): Record<string, unknown> {
  return {
    type: 'array',
    description: 'Array of named datasets: [{ id, label?, data, source?, role? }]. Data should be JSON from other tools. Do not include credentials, raw request headers, or secrets.',
    maxItems: 10,
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Stable dataset id.' },
        label: { type: 'string', description: 'Optional display label.' },
        data: { description: 'JSON rows or object data from another tool.' },
        source: {
          type: 'object',
          additionalProperties: false,
          properties: {
            alias: { type: 'string' },
            action: { type: 'string' },
            description: { type: 'string' },
          },
        },
        role: {
          type: 'string',
          enum: ['primary', 'comparison', 'baseline', 'target', 'detail', 'reference'],
        },
      },
      required: ['id', 'data'],
    },
  }
}

function toolAnnotations(tool: McpServerTool, title: string): Record<string, unknown> {
  if (LOCAL_COMPUTER_CONTROL_INTEGRATIONS.has(tool.integrationName)) {
    const readOnlyActions = new Set(['ensure_connected', 'session_status', 'snapshot', 'observe', 'screenshot', 'list_targets', 'wait', 'wait_for', 'plan', 'observe_goal', 'extract_from_screen'])
    const sessionStateActions = new Set(['start_session', 'request_human', 'resume', 'end_session', 'stop_task'])
    const readOnly = readOnlyActions.has(tool.actionName)
    return {
      title,
      readOnlyHint: readOnly,
      destructiveHint: !readOnly && !sessionStateActions.has(tool.actionName),
      idempotentHint: readOnly || tool.actionName === 'ensure_connected' || tool.actionName === 'session_status',
      openWorldHint: !readOnly && !sessionStateActions.has(tool.actionName),
    }
  }
  if (tool.integrationName === 'weavz-dynamic-dashboard') {
    return {
      title,
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }
  }
  return {
    title,
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  }
}

export function mapPropType(propType: string): string {
  switch (propType) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'FILE':
    case 'STATIC_DROPDOWN':
    case 'DROPDOWN':
    case 'DYNAMIC':
      return 'string'
    case 'NUMBER':
      return 'number'
    case 'CHECKBOX':
      return 'boolean'
    case 'ARRAY':
    case 'STATIC_MULTI_SELECT_DROPDOWN':
    case 'MULTI_SELECT_DROPDOWN':
      return 'array'
    case 'OBJECT':
    case 'JSON':
    case 'CUSTOM_AUTH':
    case 'OAUTH2':
      return 'object'
    default:
      return 'string'
  }
}

export function buildToolDescription(
  action: { displayName: string; description: string; props: Record<string, SerializedIntegrationProperty> },
  tool: McpServerTool,
  piece: { displayName: string }
): string {
  let desc = (tool.description || action.description || '').trim()
  if (!desc) desc = `${piece.displayName}: ${action.displayName}`

  const deps = Object.entries(action.props).filter(([_, prop]) => {
    return prop.refreshers && prop.refreshers.length > 0
  })

  if (deps.length > 0) {
    desc += '\n\nProperty dependencies:'
    for (const [propName, prop] of deps) {
      desc += `\n- "${propName}" requires: ${prop.refreshers!.join(', ')}`
    }
  }

  return desc
}

// ============================================================================
// RESOLVE TOOL CONNECTION
// ============================================================================

async function resolveToolConnection(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  observability?: ObservabilityContext,
  logger?: Logger,
): Promise<import('@weavz/core/connections').DecryptedConnection | null> {
  if (!await toolActionRequiresConnection(tool)) return null

  // Use the server's endUserId directly (set at creation time)
  const creatorEndUserId = mcpServer.endUserId || null

  // 1. If tool was synced from a workspace integration, use strategy-based resolution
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
            ? `This tool requires a user connection but the MCP server has no user context.`
            : `This tool requires a user connection. No ${tool.integrationName} connection found.`)
        }
        throw err
      }
    }
  }

  // 2. If tool has a direct connectionId, use it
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

  // 3. Fall through to cascading resolution
  try {
    return await resolveConnectionObserved(runtime, {
      integrationName: tool.integrationName,
      orgId: mcpServer.orgId,
      workspaceId: mcpServer.workspaceId,
      endUserId: creatorEndUserId,
    }, observability, logger)
  } catch {
    // Action may not require auth
    return null
  }
}

// ============================================================================
// FIND TOOL
// ============================================================================

async function findToolByName(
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
