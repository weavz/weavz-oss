import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  approvalRequests,
  connections,
  endUsers,
  members,
  mcpServerTools,
  workspaceIntegrations,
  workspaces,
  type Database,
  type McpServer,
  type WorkspaceIntegration,
} from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { createConnectSession, workspaceIntegrationUserConnectionExternalId } from '@weavz/core/connections'
import { getIntegrationAuthConfig, getIntegrationMetadata, listIntegrationsSummary, getIntegrationRetirement } from '@weavz/core/integrations'
import { isOAuth2IntegrationAuthType, type OAuthAppMode } from '@weavz/core/types'
import type { Runtime } from '@weavz/core/providers'
import { normalizeWorkspaceIntegrationSettings } from '@weavz/core/workspace-integration-settings'
import type { WorkspaceIntegrationSettings } from '@weavz/core/workspace-integration-settings'
import { resolveOAuthAppIdForConnect, type OAuthAppResolutionError } from '../connect/oauth-app-policy'
import { getBearerEnabledServersForWorkspace, getBearerServerBlockDetails, isBearerCompatibleWorkspaceIntegration } from './auth-mode'
import { WEAVZ_MCP_APP_RESOURCE_URI } from './app-ui'
import { syncAllWorkspaceIntegrationsToServer, syncWorkspaceIntegrationToServers } from '../workspace-sync'
import { enqueueBillingQuotaResultWarning } from '../billing/limit-warnings'

type McpToolResult = {
  structuredContent?: Record<string, unknown>
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
  _meta?: Record<string, unknown>
}

const FOCUSED_APP_ACTIONS: Record<string, typeof APP_ACTIONS[number]> = {
  weavz_open_app: 'open',
  weavz_search_integrations: 'search_integrations',
  weavz_add_integration: 'add_integration',
  weavz_connect_integration: 'connect_integration',
  weavz_disconnect_integration: 'disconnect_integration',
  weavz_remove_integration: 'remove_integration',
  weavz_open_dashboard: 'open_dashboard',
}

const APP_TOOL_NAMES = new Set([
  ...Object.keys(FOCUSED_APP_ACTIONS),
  'weavz_app',
  // Hidden compatibility aliases for clients that cached the older connector tool surface.
  'weavz_get_connector_state',
  'weavz_refresh_connections',
  'weavz_connect_integration',
  'weavz_open_dashboard',
])

const INTEGRATION_ALIAS_REGEX = /^[a-z][a-z0-9_-]*$/

const APP_ACTIONS = [
  'open',
  'refresh',
  'search_integrations',
  'add_integration',
  'connect_integration',
  'disconnect_integration',
  'remove_integration',
  'open_dashboard',
] as const

const APP_SEARCH_STOP_WORDS = new Set(['a', 'an', 'app', 'apps', 'add', 'connect', 'connector', 'integration', 'integrations', 'please', 'the', 'to', 'tool', 'tools'])

const APP_SEARCH_SYNONYMS: Record<string, string[]> = {
  email: ['gmail', 'mail'],
  file: ['storage', 'filesystem'],
  files: ['storage', 'filesystem'],
  kv: ['state'],
  message: ['slack', 'chat'],
  messages: ['slack', 'chat'],
  sheet: ['sheets', 'spreadsheet'],
  sheets: ['spreadsheet'],
  spreadsheet: ['sheets'],
  state: ['kv'],
}

export function isMcpAppToolName(name: string): boolean {
  return APP_TOOL_NAMES.has(name)
}

export function getMcpAppTools() {
  const widgetMeta = {
    ui: { resourceUri: WEAVZ_MCP_APP_RESOURCE_URI, visibility: ['model', 'app'] },
    'ui/resourceUri': WEAVZ_MCP_APP_RESOURCE_URI,
    'openai/outputTemplate': WEAVZ_MCP_APP_RESOURCE_URI,
    'openai/widgetAccessible': true,
    'openai/widgetDescription': 'Shows your Weavz workspace, connected apps, approvals, and connection actions.',
    'openai/visibility': 'public',
    'openai/toolInvocation/invoking': 'Opening Weavz...',
    'openai/toolInvocation/invoked': 'Weavz is ready.',
  }
  const selectors = {
    workspaceIntegrationId: { type: 'string', description: 'Configured workspace integration ID.' },
    integrationAlias: { type: 'string', description: 'Configured alias, such as office_slack.' },
    integrationName: { type: 'string', description: 'Catalog app slug, used only when it identifies one configured alias.' },
    connectionStrategy: { type: 'string', enum: ['per_user', 'fixed'], description: 'Everyone uses their own account: per_user (default). One shared team account: fixed, only when explicitly requested by a current workspace administrator. Existing aliases keep their sharing setting.' },
  }
  const definitions = [
    {
      name: 'weavz_open_app', title: 'Open Weavz',
      description: 'Show the connected Weavz workspace, configured apps, connection status, approval count, and dashboard links. The workspace is fixed by this connection.',
      properties: {}, required: [], readOnly: true,
    },
    {
      name: 'weavz_search_integrations', title: 'Find Weavz apps',
      description: 'Search apps available to add to the connected Weavz workspace. Returns app names, supported authentication, and suggested aliases without changing the workspace.',
      properties: { query: { type: 'string', description: 'App name or capability to find, such as Slack or spreadsheets.' } },
      required: ['query'], readOnly: true,
    },
    {
      name: 'weavz_add_integration', title: 'Add a Weavz app',
      description: 'A current workspace owner or admin can add a separate personal or team app alias. Personal credentials are the default; team sharing must be explicitly requested. Returns a connection URL when authentication is required.',
      properties: {
        integrationName: { type: 'string', description: 'Catalog app slug to add.' },
        alias: { type: 'string', description: 'Unique alias to create, such as office_slack.' },
        authMethodKey: { type: 'string', description: 'Authentication method, when the app supports more than one.' },
        oauthAppId: { type: 'string', description: 'Optional custom OAuth app ID owned by this workspace organization.' },
        displayName: { type: 'string', description: 'Optional display label.' },
        enabledActions: { type: 'array', items: { type: 'string' }, description: 'Optional action allowlist.' },
        connectionStrategy: selectors.connectionStrategy,
      },
      required: ['integrationName', 'alias'], readOnly: false,
    },
    {
      name: 'weavz_connect_integration', title: 'Connect a Weavz app',
      description: 'Create a short-lived connection URL for a configured alias. Defaults to personal access for this end user. Team access requires an explicit fixed choice and a current administrator. Authentication happens in the browser; no credentials are collected in chat.',
      properties: selectors, required: [], readOnly: false,
    },
    {
      name: 'weavz_disconnect_integration', title: 'Disconnect a Weavz app',
      description: "Disconnect this end user's personal account, or explicitly unlink a team account as a current workspace administrator. Other users' accounts are preserved. Requires confirmation.",
      properties: { ...selectors, confirm: { type: 'boolean', description: 'Must be true to confirm personal account deletion or team account unlinking.' } },
      required: ['confirm'], readOnly: false,
    },
    {
      name: 'weavz_remove_integration', title: 'Remove a Weavz app alias',
      description: "A current workspace owner or admin can remove an app alias and its MCP tools. By default, also delete this end user's personal connection for that alias. Shared accounts and other users' connections are preserved. Requires confirmation.",
      properties: {
        ...selectors,
        confirm: { type: 'boolean', description: 'Must be true to confirm removal of the workspace alias.' },
        removeConnection: { type: 'boolean', description: "Also delete this end user's connection. Defaults to true." },
      },
      required: ['confirm'], readOnly: false,
    },
    {
      name: 'weavz_open_dashboard', title: 'Get Weavz dashboard links',
      description: 'Return dashboard, workspace, MCP server, and approvals links for the connected workspace without changing it.',
      properties: {}, required: [], readOnly: true,
    },
  ]
  return definitions.map(tool => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: { type: 'object', properties: tool.properties, required: tool.required, additionalProperties: false },
    outputSchema: connectorAppOutputSchema(),
    securitySchemes: [{ type: 'oauth2', scopes: ['mcp:tools'] }],
    annotations: {
      title: tool.title,
      readOnlyHint: tool.readOnly,
      destructiveHint: !tool.readOnly,
      idempotentHint: tool.readOnly,
      openWorldHint: !tool.readOnly,
    },
    _meta: tool.name === 'weavz_open_app' ? widgetMeta : {
      ui: { visibility: ['model', 'app'] },
      'openai/widgetAccessible': true,
    },
  }))
}

function connectorStateOutputSchema() {
  return {
    type: 'object',
    properties: {
      provider: { type: 'string' },
      workspace: { type: 'object' },
      server: { type: 'object' },
      integrations: { type: 'array' },
      connectedCount: { type: 'number' },
      toolCount: { type: 'number' },
      pendingApprovals: { type: 'number' },
      dashboardUrl: { type: 'string' },
      skillsUrl: { type: 'string' },
      canManageShared: { type: 'boolean' },
    },
    required: ['workspace', 'server', 'integrations', 'connectedCount', 'toolCount', 'pendingApprovals', 'dashboardUrl'],
  }
}

function connectorAppOutputSchema() {
  const stateSchema = connectorStateOutputSchema()
  return {
    type: 'object',
    properties: {
      ...stateSchema.properties,
      connectUrl: { type: 'string' },
      integrationName: { type: 'string' },
      displayName: { type: 'string' },
      workspaceIntegrationId: { type: 'string' },
      alreadyReady: { type: 'boolean' },
      managedInDashboard: { type: 'boolean' },
      connectionStrategy: { type: 'string', enum: ['per_user', 'fixed', 'per_user_with_fallback'] },
      searchResults: { type: 'array' },
      added: { type: 'boolean' },
      removed: { type: 'boolean' },
      disconnected: { type: 'boolean' },
      needsConfirmation: { type: 'boolean' },
      error: { type: 'object' },
      links: { type: 'array' },
      docsUrl: { type: 'string' },
      mcpServerUrl: { type: 'string' },
      workspaceUrl: { type: 'string' },
      approvalsUrl: { type: 'string' },
    },
    required: [],
  }
}

function dashboardBase(runtime: Runtime): string {
  return (runtime.config.dashboardUrl || runtime.config.publicUrl).replace(/\/$/, '')
}

export function dashboardUrls(runtime: Runtime, mcpServer: McpServer) {
  const base = dashboardBase(runtime)
  return {
    dashboardUrl: base,
    mcpServerUrl: `${base}/mcp-servers/${mcpServer.id}`,
    workspaceUrl: mcpServer.workspaceId ? `${base}/workspaces/${mcpServer.workspaceId}` : base,
    approvalsUrl: `${base}/approvals`,
    connectionsUrl: `${base}/connections${mcpServer.workspaceId ? `?workspaceId=${encodeURIComponent(mcpServer.workspaceId)}` : ''}`,
    skillsUrl: `${base}/skills${mcpServer.workspaceId ? `?workspaceId=${encodeURIComponent(mcpServer.workspaceId)}` : ''}`,
  }
}

function workspaceIntegrationConnectionUrl(runtime: Runtime, mcpServer: McpServer, workspaceIntegrationId: string): string {
  const base = dashboardBase(runtime)
  const workspaceId = mcpServer.workspaceId || ''
  const params = new URLSearchParams({
    workspaceId,
    newConnection: '1',
    workspaceIntegrationId,
  })
  return `${base}/connections?${params.toString()}`
}

function connectorProvider(mcpServer: McpServer): string {
  const settings = mcpServer.settings as { connector?: { provider?: string } } | null
  return settings?.connector?.provider || 'mcp'
}

function aliasFromIntegrationName(integrationName: string): string {
  const normalized = integrationName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/-+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  const withLetter = /^[a-z]/.test(normalized) ? normalized : `app_${normalized}`
  return withLetter.slice(0, 64) || 'app'
}

function validateAlias(alias: string): string | null {
  if (alias.length > 64 || !INTEGRATION_ALIAS_REGEX.test(alias)) {
    return 'Alias must be lowercase, start with a letter, and contain only letters, numbers, underscores, or hyphens.'
  }
  return null
}

function nextAvailableAlias(baseAlias: string, existingAliases: Set<string>): string {
  const base = aliasFromIntegrationName(baseAlias)
  if (!existingAliases.has(base)) return base
  for (let index = 2; index < 100; index += 1) {
    const suffix = `_${index}`
    const candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`
    if (!existingAliases.has(candidate)) return candidate
  }
  return `${base.slice(0, 55)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`
}

function connectorDefaultSettings(integrationName: string): WorkspaceIntegrationSettings {
  if (integrationName === 'advanced-code') {
    return normalizeWorkspaceIntegrationSettings(integrationName, {
      advancedCode: {
        timeoutSeconds: 300,
        sandboxPersistence: 'ephemeral',
        storageMountScope: 'end_user',
      },
    })
  }

  return normalizeWorkspaceIntegrationSettings(integrationName, undefined)
}

function connectorUserExternalIds(endUserId: string, workspaceIntegrationId: string): string[] {
  return [
    workspaceIntegrationUserConnectionExternalId({ endUserId, workspaceIntegrationId }),
    `${endUserId}_${workspaceIntegrationId}`,
  ]
}

function primaryConnectorUserExternalId(endUserId: string, workspaceIntegrationId: string): string {
  return connectorUserExternalIds(endUserId, workspaceIntegrationId)[0]
}

async function canManageConnectorWorkspace(db: Database, server: McpServer): Promise<boolean> {
  if (!server.workspaceId || !server.endUserId) return false
  const [actor] = await db.select({ authUserId: endUsers.authUserId }).from(endUsers).where(and(
    eq(endUsers.id, server.endUserId), eq(endUsers.orgId, server.orgId), eq(endUsers.workspaceId, server.workspaceId),
  )).limit(1)
  if (!actor?.authUserId) return false
  const [member] = await db.select({ role: members.role }).from(members).where(and(
    eq(members.organizationId, server.orgId), eq(members.userId, actor.authUserId),
  )).limit(1)
  return Boolean(member?.role.split(',').some(role => role.trim() === 'owner' || role.trim() === 'admin'))
}

function managerRequired(): McpToolResult {
  return errorResult('Ask a workspace owner or admin to add or change app aliases and team connections.', {
    error: { code: 'WORKSPACE_MANAGER_REQUIRED', message: 'A current workspace owner or admin must manage shared app access.' },
  })
}

function requestedConnectionStrategy(args: Record<string, unknown>): 'per_user' | 'fixed' | null {
  if (args.connectionStrategy === undefined || args.connectionStrategy === 'per_user') return 'per_user'
  return args.connectionStrategy === 'fixed' ? 'fixed' : null
}

function connectionIsActive(connection: { status: string; suspended?: boolean; suspendedAt?: Date | null }): boolean {
  return connection.status === 'ACTIVE' && !connection.suspended && !connection.suspendedAt
}

function appSearchTokens(query: string): string[] {
  const rawTokens = query
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .map(token => token.trim())
    .filter(token => token && !APP_SEARCH_STOP_WORDS.has(token))
  const expanded = new Set<string>()
  for (const token of rawTokens) {
    expanded.add(token)
    for (const synonym of APP_SEARCH_SYNONYMS[token] || []) expanded.add(synonym)
  }
  return Array.from(expanded)
}

function scoreAppSearchResult(item: Awaited<ReturnType<typeof listIntegrationsSummary>>[number], tokens: string[]): number {
  if (tokens.length === 0) return 1
  const fields = [
    item.name,
    item.displayName,
    item.description,
    ...(Array.isArray(item.categories) ? item.categories : []),
  ].filter(Boolean).map(value => String(value).toLowerCase())
  let score = 0
  for (const token of tokens) {
    if (fields.some(field => field === token)) score += 10
    else if (fields.some(field => field.includes(token))) score += 4
  }
  return score
}

export async function loadConnectorState(db: Database, runtime: Runtime, mcpServer: McpServer) {
  const urls = dashboardUrls(runtime, mcpServer)
  if (!mcpServer.workspaceId) {
    return {
      provider: connectorProvider(mcpServer),
      workspace: null,
      server: { id: mcpServer.id, name: mcpServer.name, mode: mcpServer.mode },
      integrations: [],
      connectedCount: 0,
      toolCount: 0,
      pendingApprovals: 0,
      canManageShared: false,
      ...urls,
    }
  }

  const connectionFields = { id: connections.id, orgId: connections.orgId, workspaceId: connections.workspaceId, endUserId: connections.endUserId, scope: connections.scope, integrationName: connections.integrationName, authMethodKey: connections.authMethodKey, externalId: connections.externalId, status: connections.status, suspended: connections.suspended, suspendedAt: connections.suspendedAt }
  const [canManageShared, [workspace], workspaceIntegrationRows, connectionRows, [toolCountRow], [approvalCountRow]] = await Promise.all([
    canManageConnectorWorkspace(db, mcpServer),
    db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug }).from(workspaces)
      .where(and(eq(workspaces.id, mcpServer.workspaceId), eq(workspaces.orgId, mcpServer.orgId)))
      .limit(1),
    db.select().from(workspaceIntegrations)
      .where(eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId))
      .orderBy(workspaceIntegrations.sortOrder),
    mcpServer.endUserId
      ? db.select(connectionFields).from(connections).where(and(eq(connections.endUserId, mcpServer.endUserId), eq(connections.orgId, mcpServer.orgId), eq(connections.workspaceId, mcpServer.workspaceId)))
      : Promise.resolve([]),
    db.select({ total: sql<number>`count(*)::int` }).from(mcpServerTools)
      .where(eq(mcpServerTools.mcpServerId, mcpServer.id)),
    db.select({ total: sql<number>`count(*)::int` }).from(approvalRequests)
      .where(and(
        eq(approvalRequests.mcpServerId, mcpServer.id),
        eq(approvalRequests.status, 'pending'),
      )),
  ])

  const sharedIds = workspaceIntegrationRows.filter(row => row.connectionStrategy === 'fixed' && row.connectionId).map(row => row.connectionId!)
  const sharedConnections = sharedIds.length ? await db.select(connectionFields).from(connections).where(and(
    inArray(connections.id, sharedIds), eq(connections.orgId, mcpServer.orgId), isNull(connections.endUserId),
  )) : []

  const integrationCounts = workspaceIntegrationRows.reduce<Record<string, number>>((counts, row) => {
    counts[row.integrationName] = (counts[row.integrationName] || 0) + 1
    return counts
  }, {})
  const endUserExternalPrefix = mcpServer.endUserId || 'connector'

  const integrations = []
  for (const row of workspaceIntegrationRows) {
    const metadata = await getIntegrationMetadata(row.integrationName)
    const authConfig = await getIntegrationAuthConfig(row.integrationName, row.authMethodKey)
    const scopedExternalIds = connectorUserExternalIds(endUserExternalPrefix, row.id)
    const matchingConnections = connectionRows.filter(conn =>
      conn.integrationName === row.integrationName
      && conn.endUserId === mcpServer.endUserId && conn.orgId === mcpServer.orgId && conn.workspaceId === mcpServer.workspaceId && conn.scope === 'USER'
      && connectionIsActive(conn) && (!row.authMethodKey || conn.authMethodKey === row.authMethodKey),
    )
    const legacyConnected = integrationCounts[row.integrationName] === 1 && matchingConnections.length > 0
    const usesExternalAuth = Boolean(authConfig && authConfig.type !== 'NONE')
    const personalConnected = scopedExternalIds.some(externalId =>
      matchingConnections.some(conn => conn.externalId === externalId),
    ) || legacyConnected
    const sharedConnected = sharedConnections.some(conn => conn.id === row.connectionId && conn.orgId === mcpServer.orgId && !conn.endUserId
      && ((conn.scope === 'WORKSPACE' && conn.workspaceId === mcpServer.workspaceId) || (conn.scope === 'ORGANIZATION' && !conn.workspaceId)) && conn.integrationName === row.integrationName
      && (!row.authMethodKey || conn.authMethodKey === row.authMethodKey) && connectionIsActive(conn))
    const connected = !usesExternalAuth || (row.connectionStrategy === 'fixed' ? sharedConnected : personalConnected)
    const connectable = usesExternalAuth && (row.connectionStrategy !== 'fixed' || canManageShared)
    const dashboardUrl = workspaceIntegrationConnectionUrl(runtime, mcpServer, row.id)
    const actionLabel = usesExternalAuth
      ? (connected ? 'Reconnect' : 'Connect')
      : 'Manage'
    integrations.push({
      workspaceIntegrationId: row.id,
      integrationName: row.integrationName,
      alias: row.alias,
      displayName: row.displayName || metadata?.displayName || row.integrationName,
      logoUrl: metadata?.logoUrl || null,
      connectionStrategy: row.connectionStrategy,
      authType: authConfig?.type || null,
      connectable,
      dashboardUrl,
      actionLabel,
      actionable: !usesExternalAuth || connectable,
      connected,
      connectorManaged: row.connectionStrategy === 'per_user' && !row.connectionId,
      disconnectable: connectable && connected,
      removable: canManageShared,
    })
  }

  return {
    provider: connectorProvider(mcpServer),
    workspace: workspace || null,
    server: {
      id: mcpServer.id,
      name: mcpServer.name,
      mode: mcpServer.mode,
      authMode: mcpServer.authMode,
    },
    integrations,
    canManageShared,
    connectedCount: integrations.filter(row => row.connected).length,
    toolCount: Number(toolCountRow?.total ?? 0),
    pendingApprovals: Number(approvalCountRow?.total ?? 0),
    ...urls,
  }
}

async function refreshConnectorToolSurface(db: Database, mcpServer: McpServer): Promise<void> {
  if (!mcpServer.workspaceId) return
  await syncAllWorkspaceIntegrationsToServer(db, mcpServer.workspaceId, mcpServer.id)
}

function textResult(text: string, structuredContent?: Record<string, unknown>, meta?: Record<string, unknown>): McpToolResult {
  return {
    structuredContent,
    content: [{ type: 'text', text }],
    ...(meta ? { _meta: meta } : {}),
  }
}

function errorResult(message: string, structuredContent?: Record<string, unknown>, meta?: Record<string, unknown>): McpToolResult {
  return {
    structuredContent,
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
    ...(meta ? { _meta: meta } : {}),
  }
}

function oauthAppErrorResult(runtime: Runtime, error: OAuthAppResolutionError): McpToolResult {
  const base = dashboardBase(runtime)
  const details = error.details && typeof error.details === 'object' ? error.details as Record<string, unknown> : {}
  const setupPath = typeof details.setupPath === 'string' ? details.setupPath : '/settings?tab=oauth-apps'
  const billingPath = typeof details.billingPath === 'string' ? details.billingPath : '/billing'
  const needsUpgrade = details.upgradeRequired === true || error.code === 'CUSTOM_OAUTH_APP_PLAN_REQUIRED'
  const primaryUrl = `${base}${needsUpgrade ? billingPath : setupPath}`
  const title = needsUpgrade ? 'Upgrade to register this OAuth app' : 'Register your OAuth app'
  const actionLabel = needsUpgrade ? 'Upgrade to Team' : 'Open OAuth Apps'

  return errorResult(error.error, {
    error: {
      code: error.code,
      title,
      message: error.error,
      details,
    },
    links: [
      {
        kind: needsUpgrade ? 'billing' : 'dashboard',
        label: actionLabel,
        url: primaryUrl,
      },
    ],
    dashboardUrl: primaryUrl,
  })
}

async function connectorStateWithExtras(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  extras: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return {
    ...await loadConnectorState(db, runtime, mcpServer),
    ...extras,
  }
}

async function resolveWorkspaceIntegration(
  db: Database,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<WorkspaceIntegration | null> {
  if (!mcpServer.workspaceId) return null

  const rows = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId))
    .orderBy(workspaceIntegrations.sortOrder)

  const workspaceIntegrationId = typeof args.workspaceIntegrationId === 'string' ? args.workspaceIntegrationId : null
  const integrationAlias = typeof args.integrationAlias === 'string' ? args.integrationAlias : null
  const integrationName = typeof args.integrationName === 'string' ? args.integrationName : null

  if (!workspaceIntegrationId && !integrationAlias && typeof args.alias !== 'string' && !integrationName) return null
  let matches = rows.filter(row => (!workspaceIntegrationId || row.id === workspaceIntegrationId)
    && (!integrationAlias || row.alias === integrationAlias)
    && (typeof args.alias !== 'string' || row.alias === args.alias)
    && (!integrationName || row.integrationName === integrationName))
  if (matches.length > 1 && !workspaceIntegrationId && !integrationAlias && typeof args.alias !== 'string') {
    const strategy = requestedConnectionStrategy(args)
    matches = matches.filter(row => strategy === 'fixed' ? row.connectionStrategy === 'fixed' : row.connectionStrategy !== 'fixed')
  }
  return matches.length === 1 ? matches[0] : null
}

async function handleSearchIntegrations(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (!mcpServer.workspaceId) return errorResult('This MCP server is not attached to a workspace.')

  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
  const existingRows = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId))
  const existingAliases = new Set(existingRows.map(row => row.alias))
  const bearerServers = await getBearerEnabledServersForWorkspace(db, mcpServer.workspaceId)
  const bearerBlockDetails = bearerServers.length > 0
    ? getBearerServerBlockDetails(bearerServers.map(server => server.name))
    : null
  const dashboardBaseUrl = dashboardBase(runtime)
  const bearerBlockUrl = bearerServers.length === 1
    ? `${dashboardBaseUrl}/mcp-servers/${bearerServers[0].id}`
    : `${dashboardBaseUrl}/workspaces/${mcpServer.workspaceId}`
  const summaries = await listIntegrationsSummary()
  const tokens = appSearchTokens(query)
  const searchResults = summaries
    .map(item => ({ item, score: scoreAppSearchResult(item, tokens) }))
    .filter(result => tokens.length === 0 || result.score > 0)
    .sort((a, b) => b.score - a.score || a.item.displayName.localeCompare(b.item.displayName))
    .slice(0, 24)
    .map(({ item }) => {
      const personalAliases = existingRows.filter(row => row.integrationName === item.name && row.connectionStrategy === 'per_user')
      const blockedByBearer = Boolean(bearerBlockDetails && item.auth?.type && item.auth.type !== 'NONE')
      return {
        integrationName: item.name,
        displayName: item.displayName,
        description: item.description || '',
        logoUrl: item.logoUrl || null,
        authType: item.auth?.type || null,
        suggestedAlias: nextAvailableAlias(item.name, existingAliases),
        suggestedTeamAlias: nextAvailableAlias(`${item.name}_team`, existingAliases),
        alreadyConfigured: existingRows.some(row => row.integrationName === item.name),
        ...(personalAliases.length === 1 ? { personalWorkspaceIntegrationId: personalAliases[0].id, personalAlias: personalAliases[0].alias } : {}),
        ...(blockedByBearer && bearerBlockDetails ? {
          blockedReason: bearerBlockDetails.message,
          links: [
            { kind: 'dashboard', label: bearerBlockDetails.actionLabel, url: bearerBlockUrl },
            { kind: 'docs', label: 'Read docs', url: bearerBlockDetails.docsUrl },
          ],
        } : {}),
      }
    })

  const structuredContent = await connectorStateWithExtras(db, runtime, mcpServer, {
    searchResults,
    query,
  })
  return textResult(`Found ${searchResults.length} Weavz integration${searchResults.length === 1 ? '' : 's'}${query ? ` for "${query}"` : ''}.`, structuredContent)
}

async function handleAddIntegration(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (!mcpServer.workspaceId || !mcpServer.endUserId) {
    return errorResult('This MCP server is not attached to a workspace end user.')
  }

  const integrationName = typeof args.integrationName === 'string' ? args.integrationName.trim() : ''
  if (!integrationName) return errorResult('integrationName is required for add_integration.')

  const retirement = getIntegrationRetirement(integrationName)
  if (retirement) return errorResult(`${retirement.reason} Existing configurations remain supported.`, {
    error: { code: 'INTEGRATION_RETIRED', replacement: retirement.replacement ?? null },
  })

  const requestedStrategy = requestedConnectionStrategy(args)
  if (!requestedStrategy) return errorResult('Choose per_user for personal access or fixed for team access. Configure advanced fallback access in the dashboard.')
  if (!await canManageConnectorWorkspace(db, mcpServer)) return managerRequired()

  const metadata = await getIntegrationMetadata(integrationName)
  if (!metadata) return errorResult(`Integration not found: ${integrationName}`)

  const existingRows = await db.select().from(workspaceIntegrations)
    .where(eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId))
  const existingAliases = new Set(existingRows.map(row => row.alias))
  const requestedAlias = typeof args.alias === 'string'
    ? args.alias.trim()
    : typeof args.integrationAlias === 'string'
      ? args.integrationAlias.trim()
      : ''
  const alias = requestedAlias || nextAvailableAlias(integrationName, existingAliases)
  const aliasError = validateAlias(alias)
  if (aliasError) return errorResult(aliasError)
  if (requestedAlias && existingAliases.has(alias)) return errorResult(`Alias already exists in this server workspace: ${alias}`)

  const enabledActions = Array.isArray(args.enabledActions)
    ? args.enabledActions.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : undefined
  if (enabledActions) {
    for (const actionName of enabledActions) {
      if (!metadata.actions[actionName]) return errorResult(`Action '${actionName}' not found on ${integrationName}.`)
    }
  }

  const authOptions = (metadata.authOptions || []).filter(option => option.type !== 'NONE')
  const requestedAuthMethodKey = typeof args.authMethodKey === 'string' ? args.authMethodKey.trim() : ''
  if (authOptions.length > 1 && !requestedAuthMethodKey) {
    return errorResult(`authMethodKey is required for ${integrationName}. Available methods: ${authOptions.map(option => option.key).join(', ')}`)
  }
  const authConfig = requestedAuthMethodKey
    ? authOptions.find(option => option.key === requestedAuthMethodKey)
    : authOptions[0] || null
  if (requestedAuthMethodKey && !authConfig) {
    return errorResult(`Unknown authMethodKey '${requestedAuthMethodKey}' for ${integrationName}.`)
  }
  const requiresAuth = Boolean(authConfig && authConfig.type !== 'NONE')
  const connectionStrategy = requiresAuth ? requestedStrategy : 'fixed' as const
  let oauthAppId: string | undefined
  let oauthAppMode: OAuthAppMode | null = null

  if (requiresAuth && authConfig && isOAuth2IntegrationAuthType(authConfig.type)) {
    const requestedOAuthAppId = typeof args.oauthAppId === 'string' ? args.oauthAppId : undefined
    oauthAppMode = requestedOAuthAppId ? 'custom' : 'weavz_managed'
    const appResolution = await resolveOAuthAppIdForConnect(runtime, mcpServer.orgId, integrationName, oauthAppMode, requestedOAuthAppId)
    if ('error' in appResolution) return oauthAppErrorResult(runtime, appResolution.error)
    oauthAppId = oauthAppMode === 'custom' ? appResolution.oauthAppId : undefined
  }

  if (requiresAuth && connectionStrategy !== 'fixed' && !isBearerCompatibleWorkspaceIntegration({ connectionStrategy, connectionId: null })) {
    const bearerServers = await getBearerEnabledServersForWorkspace(db, mcpServer.workspaceId)
    if (bearerServers.length > 0) {
      const details = getBearerServerBlockDetails(bearerServers.map(server => server.name))
      const base = dashboardBase(runtime)
      const primaryDashboardUrl = bearerServers.length === 1
        ? `${base}/mcp-servers/${bearerServers[0].id}`
        : `${base}/workspaces/${mcpServer.workspaceId}`
      return errorResult(details.message, {
        error: {
          code: details.code,
          title: details.title,
          message: details.message,
          bearerServers: bearerServers.map(server => ({
            id: server.id,
            name: server.name,
            authMode: server.authMode,
            dashboardUrl: `${base}/mcp-servers/${server.id}`,
          })),
        },
        links: [
          {
            kind: 'dashboard',
            label: details.actionLabel,
            url: primaryDashboardUrl,
          },
          {
            kind: 'docs',
            label: 'Read docs',
            url: details.docsUrl,
          },
        ],
        dashboardUrl: primaryDashboardUrl,
        docsUrl: details.docsUrl,
      })
    }
  }

  const settings = connectorDefaultSettings(integrationName)
  let created: WorkspaceIntegration
  try {
    ;[created] = await db.insert(workspaceIntegrations).values({
	      workspaceId: mcpServer.workspaceId,
	      integrationName,
	      alias,
	      authMethodKey: authConfig?.key || null,
	      oauthAppMode,
	      oauthAppId: oauthAppId || null,
	      connectionStrategy,
      connectionId: null,
      displayName: typeof args.displayName === 'string' && args.displayName.trim() ? args.displayName.trim() : null,
      enabledActions: enabledActions || null,
      settings,
      sortOrder: existingRows.length,
    }).returning()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/duplicate|unique/i.test(message)) return errorResult(`Alias already exists in this server workspace: ${alias}`)
    throw error
  }

  await syncWorkspaceIntegrationToServers(db, created, [mcpServer.id])

  let connectResult: McpToolResult | null = null
  if (requiresAuth) {
    connectResult = await handleConnectIntegration(db, runtime, mcpServer, { workspaceIntegrationId: created.id, connectionStrategy })
    if (connectResult.isError) return connectResult
  }

  const connectData = connectResult?.structuredContent || {}
  const structuredContent = await connectorStateWithExtras(db, runtime, mcpServer, {
    added: true,
    integrationName,
    displayName: created.displayName || metadata.displayName || integrationName,
    workspaceIntegrationId: created.id,
    alias: created.alias,
    connectionStrategy: created.connectionStrategy,
    ...connectData,
  })
  const connectUrl = typeof connectData.connectUrl === 'string' ? connectData.connectUrl : null
  const message = connectUrl
    ? `Added ${metadata.displayName || integrationName} as ${created.alias}. Open this Weavz connection URL to connect it: ${connectUrl}`
    : `Added ${metadata.displayName || integrationName} as ${created.alias}. It is ready to use.`
  return textResult(message, structuredContent)
}

async function deleteConnectorUserConnections(
  db: Database,
  mcpServer: McpServer,
  integration: WorkspaceIntegration,
): Promise<number> {
  if (!mcpServer.endUserId) return 0
  let removed = 0
  for (const externalId of connectorUserExternalIds(mcpServer.endUserId, integration.id)) {
    const rows = await db.delete(connections)
      .where(and(
        eq(connections.orgId, mcpServer.orgId),
        eq(connections.workspaceId, mcpServer.workspaceId!),
        eq(connections.endUserId, mcpServer.endUserId),
        eq(connections.scope, 'USER'),
        eq(connections.integrationName, integration.integrationName),
        integration.authMethodKey ? eq(connections.authMethodKey, integration.authMethodKey) : undefined,
        eq(connections.externalId, externalId),
      ))
      .returning({ id: connections.id })
    removed += rows.length
  }
  return removed
}

async function handleDisconnectIntegration(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (args.confirm !== true) {
    return textResult('Confirmation required before disconnecting this user from the integration alias.', {
      needsConfirmation: true,
      action: 'disconnect_integration',
    })
  }
  const selected = await resolveWorkspaceIntegration(db, mcpServer, args)
  if (!selected) return errorResult('Integration is not configured in this server workspace.')

  const strategy = requestedConnectionStrategy(args)
  if (!strategy) return errorResult('Choose personal or team access before disconnecting.')
  if (selected.connectionStrategy === 'fixed') {
    if (strategy !== 'fixed') return errorResult('This is a team alias. Choose For my team explicitly to disconnect it; your personal connections are unchanged.')
    if (!await canManageConnectorWorkspace(db, mcpServer)) return managerRequired()
    const cleared = await db.update(workspaceIntegrations).set({ connectionId: null, updatedAt: new Date() }).where(and(
      eq(workspaceIntegrations.id, selected.id), eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId!),
      selected.connectionId ? eq(workspaceIntegrations.connectionId, selected.connectionId) : isNull(workspaceIntegrations.connectionId),
    )).returning({ id: workspaceIntegrations.id })
    if (!cleared.length) return errorResult('The team connection changed. Refresh this view before disconnecting it.')
    return textResult(`Disconnected the team connection from ${selected.alias}. Other aliases keep their existing connections.`, await connectorStateWithExtras(db, runtime, mcpServer, { disconnected: true, workspaceIntegrationId: selected.id, alias: selected.alias, connectionStrategy: 'fixed' }))
  }
  if (strategy === 'fixed') return errorResult('This alias is personal. Create a separate team alias instead of changing its sharing setting.')

  const removedCount = await deleteConnectorUserConnections(db, mcpServer, selected)
  const structuredContent = await connectorStateWithExtras(db, runtime, mcpServer, {
    disconnected: true,
    removedConnectionCount: removedCount,
    workspaceIntegrationId: selected.id,
    alias: selected.alias,
  })
  return textResult(`Disconnected this user from ${selected.alias}.`, structuredContent)
}

async function handleRemoveIntegration(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (args.confirm !== true) {
    return textResult('Confirmation required before removing this integration alias from the server workspace.', {
      needsConfirmation: true,
      action: 'remove_integration',
    })
  }
  if (!await canManageConnectorWorkspace(db, mcpServer)) return managerRequired()
  const selected = await resolveWorkspaceIntegration(db, mcpServer, args)
  if (!selected) return errorResult('Integration is not configured in this server workspace.')

  const removeConnection = args.removeConnection !== false
  const removedConnectionCount = removeConnection && selected.connectionStrategy !== 'fixed' ? await deleteConnectorUserConnections(db, mcpServer, selected) : 0
  await db.delete(workspaceIntegrations)
    .where(and(
      eq(workspaceIntegrations.id, selected.id),
      eq(workspaceIntegrations.workspaceId, selected.workspaceId),
    ))
    .returning({ id: workspaceIntegrations.id })

  const structuredContent = await connectorStateWithExtras(db, runtime, mcpServer, {
    removed: true,
    removedConnectionCount,
    workspaceIntegrationId: selected.id,
    alias: selected.alias,
  })
  return textResult(`Removed ${selected.alias} from this server workspace.`, structuredContent)
}

async function handleConnectIntegration(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (!mcpServer.workspaceId || !mcpServer.endUserId) {
    return errorResult('This MCP server is not attached to a workspace end user.')
  }

  const selected = await resolveWorkspaceIntegration(db, mcpServer, args)
  if (!selected) return errorResult('Integration is not configured in this server workspace.')
  const strategy = requestedConnectionStrategy(args)
  if (!strategy) return errorResult('Choose per_user for personal access or fixed for team access. Configure advanced fallback access in the dashboard.')

  const authConfig = await getIntegrationAuthConfig(selected.integrationName, selected.authMethodKey)
  if (!authConfig || authConfig.type === 'NONE') {
    const urls = dashboardUrls(runtime, mcpServer)
    return textResult(`${selected.displayName || selected.integrationName} is built in and does not require a connection.`, {
      integrationName: selected.integrationName,
      displayName: selected.displayName || selected.integrationName,
      workspaceIntegrationId: selected.id,
      alreadyReady: true,
      dashboardUrl: urls.workspaceUrl,
    })
  }

  if (strategy === 'fixed' && selected.connectionStrategy !== 'fixed') return errorResult('This alias is personal. Add a separate team alias to share a connection; its existing sharing setting will stay unchanged.')
  if (strategy === 'per_user' && selected.connectionStrategy === 'fixed') return errorResult('This is a team alias. Choose an existing personal alias or ask a workspace admin to add one. To manage the team connection, choose For my team explicitly.')
  if (strategy === 'fixed' && !await canManageConnectorWorkspace(db, mcpServer)) return managerRequired()

  let sharedExternalId = `wi:${selected.id}`
  if (strategy === 'fixed' && selected.connectionId) {
    const [existing] = await db.select().from(connections).where(and(
      eq(connections.id, selected.connectionId), eq(connections.orgId, mcpServer.orgId), eq(connections.integrationName, selected.integrationName),
      selected.authMethodKey ? eq(connections.authMethodKey, selected.authMethodKey) : undefined,
    )).limit(1)
    if (!existing || existing.endUserId || existing.workspaceId !== mcpServer.workspaceId || existing.scope !== 'WORKSPACE' || existing.authMethodKey !== authConfig.key) {
      const dashboardUrl = workspaceIntegrationConnectionUrl(runtime, mcpServer, selected.id)
      return textResult('This existing connection has a different sharing scope. Manage it in the dashboard or add a separate team alias.', { managedInDashboard: true, dashboardUrl, workspaceIntegrationId: selected.id })
    }
    sharedExternalId = existing.externalId
  }

  const quota = await checkResourceQuota(db, runtime.cache, mcpServer.orgId, 'connections', undefined, { billingEnabled: isBillingEnforced(runtime.config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId: mcpServer.orgId,
    metric: 'connections',
    metricLabel: 'Connections',
    quota,
  })
  if (!quota.allowed) {
    return errorResult(`Connection limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan).`)
  }

  let oauthAppId: string | undefined
  let oauthAppMode: OAuthAppMode | undefined
  if (authConfig.type.includes('OAUTH2')) {
    oauthAppMode = (selected.oauthAppId ? 'custom' : (selected.oauthAppMode as OAuthAppMode | null)) || 'weavz_managed'
    const appResolution = await resolveOAuthAppIdForConnect(runtime, mcpServer.orgId, selected.integrationName, oauthAppMode, selected.oauthAppId || undefined)
    if ('error' in appResolution) return oauthAppErrorResult(runtime, appResolution.error)
    oauthAppId = appResolution.oauthAppId
  }

  const displayName = selected.displayName || selected.alias || selected.integrationName
  const result = await createConnectSession(db, {
    orgId: mcpServer.orgId,
    workspaceId: mcpServer.workspaceId,
    workspaceIntegrationId: selected.id,
    integrationName: selected.integrationName,
    authMethodKey: authConfig.key,
    connectionName: strategy === 'fixed' ? `${displayName} (team)` : `${displayName} (personal)`,
    externalId: strategy === 'fixed' ? sharedExternalId : primaryConnectorUserExternalId(mcpServer.endUserId, selected.id),
    ...(strategy === 'fixed' ? {} : { endUserId: mcpServer.endUserId }),
    scope: strategy === 'fixed' ? 'WORKSPACE' : 'USER',
    oauthAppMode,
    oauthAppId,
    publicUrl: runtime.config.publicUrl,
  })

  const structuredContent = {
    connectUrl: result.connectUrl,
    integrationName: selected.integrationName,
    displayName,
    workspaceIntegrationId: selected.id,
    connectionStrategy: strategy,
  }

  return textResult(`Open this Weavz connection URL to connect ${displayName}: ${result.connectUrl}`, structuredContent)
}

export async function handleMcpAppToolCall(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const focusedAction = FOCUSED_APP_ACTIONS[name]
  if (focusedAction && args.action !== undefined && args.action !== focusedAction) {
    return errorResult('This tool does not support a different app action.')
  }
  const action = focusedAction ?? (typeof args.action === 'string' ? args.action : undefined)
  if (
    name === 'weavz_app'
    && action
    && !APP_ACTIONS.includes(action as typeof APP_ACTIONS[number])
  ) {
    return errorResult(`Unknown Weavz app action: ${action}`)
  }

  if (action === 'search_integrations') {
    return handleSearchIntegrations(db, runtime, mcpServer, args)
  }

  if (action === 'add_integration') {
    return handleAddIntegration(db, runtime, mcpServer, args)
  }

  if (name === 'weavz_connect_integration' || action === 'connect_integration') {
    return handleConnectIntegration(db, runtime, mcpServer, args)
  }

  if (action === 'disconnect_integration') {
    return handleDisconnectIntegration(db, runtime, mcpServer, args)
  }

  if (action === 'remove_integration') {
    return handleRemoveIntegration(db, runtime, mcpServer, args)
  }

  if (name === 'weavz_open_dashboard' || action === 'open_dashboard') {
    const urls = dashboardUrls(runtime, mcpServer)
    return textResult(`Open Weavz dashboard: ${urls.mcpServerUrl}`, urls)
  }

  if (
    name === 'weavz_app'
    || name === 'weavz_get_connector_state'
    || name === 'weavz_refresh_connections'
    || action === 'open'
    || action === 'refresh'
    || action === undefined
  ) {
    if (name !== 'weavz_open_app') await refreshConnectorToolSurface(db, mcpServer)
    const state = await loadConnectorState(db, runtime, mcpServer)
    const meta = name === 'weavz_app' || name === 'weavz_open_app'
      ? {
          ui: { resourceUri: WEAVZ_MCP_APP_RESOURCE_URI, visibility: ['model', 'app'] },
          'ui/resourceUri': WEAVZ_MCP_APP_RESOURCE_URI,
          'openai/outputTemplate': WEAVZ_MCP_APP_RESOURCE_URI,
          'openai/widgetAccessible': true,
          'openai/widgetDescription': 'Shows your Weavz MCP app workspace, connected integrations, approvals, and connection actions.',
          'openai/visibility': 'public',
        }
      : undefined
    return textResult(`Weavz app is ready with ${state.integrations.length} configured integrations and ${state.connectedCount} connected accounts.`, state, meta)
  }

  return errorResult(`Unknown Weavz app tool: ${name}`)
}
