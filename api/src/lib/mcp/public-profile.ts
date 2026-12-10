import { and, eq } from 'drizzle-orm'
import { mcpServerTools, workspaceIntegrations, type Database, type McpServer, type McpServerTool } from '@weavz/core/db'

/** Server-owned directory profile. Never derive this authority from client metadata. */
export const OPENAI_PUBLIC_PROFILE = 'openai-public-v1' as const
export type McpConnectorAccessProfile = typeof OPENAI_PUBLIC_PROFILE
export const OPENAI_PUBLIC_RESOURCE_PATH = '/mcp/weavz/openai'
// Distinct opaque prefixes also fence old runtime versions that know only mcp_/mcpo_/mcpr_.
export const OPENAI_PUBLIC_CODE_PREFIX = 'mcpac_'
export const OPENAI_PUBLIC_ACCESS_PREFIX = 'mcpa_'
export const OPENAI_PUBLIC_REFRESH_PREFIX = 'mcpar_'
export const OPENAI_PUBLIC_ACCESS_ISSUER = 'mcp_openai_public_access_v1'
export const OPENAI_PUBLIC_REFRESH_ISSUER = 'mcp_openai_public_refresh_v1'
export const OPENAI_PUBLIC_REQUESTER = 'mcp_openai_public_v1'

export function openaiPublicResourceUrl(publicUrl: string): string {
  return `${publicUrl.replace(/\/$/, '')}${OPENAI_PUBLIC_RESOURCE_PATH}`
}

export function isOpenaiPublicResource(resource: string | null | undefined, publicUrl: string): boolean {
  return resource === openaiPublicResourceUrl(publicUrl)
}

export function acceptsMcpAccessIssuer(issuedBy: string | null, profile?: McpConnectorAccessProfile): boolean {
  if (profile === OPENAI_PUBLIC_PROFILE) return issuedBy === OPENAI_PUBLIC_ACCESS_ISSUER
  // Refresh credentials, including malformed tokens with an access prefix, are never access grants.
  return !issuedBy?.startsWith('mcp_openai_public_')
    && !issuedBy?.endsWith('refresh_token')
}

type Operation = { readOnly: boolean; destructive: boolean; openWorld: boolean }
const read = { readOnly: true, destructive: false, openWorld: true } as const
const write = { readOnly: false, destructive: true, openWorld: true } as const
const localRead = { readOnly: true, destructive: false, openWorld: false } as const
const localWrite = { readOnly: false, destructive: true, openWorld: false } as const

/** Explicit review inventory. New catalog operations are unavailable until added here and reviewed.
 * No catch-all API requests, code/shell executors, financial transfers or investment trading.
 * Every write in this first version requires a separate, input-bound human confirmation.
 */
export const OPENAI_PUBLIC_OPERATIONS: Readonly<Record<string, Readonly<Record<string, Operation>>>> = {
  storage: { read_file: localRead, list_files: localRead, get_download_url: localRead, write_file: localWrite, delete_file: localWrite },
  slack: {
    get_message: read, get_channel_history: read, get_thread_replies: read, get_message_permalink: read,
    search_messages: read, find_user_by_email: read, find_user_by_handle: read, find_user_by_id: read,
    list_users: read, get_file: read, list_channels: read,
    send_channel_message: write, send_direct_message: write, update_message: write, delete_message: write,
  },
  gmail: {
    list_messages: read, get_message: read, get_attachment: read, list_threads: read, get_thread: read,
    list_labels: read, get_label: read,
    send_email: write, reply_to_email: write, forward_email: write, trash_message: write, delete_message: write,
  },
  'google-calendar': {
    list_calendars: read, list_events: read, get_event: read,
    create_event: write, update_event: write, delete_event: write,
  },
  notion: {
    'notion-find-database-item': read, getPageOrBlockChildren: read, retrieve_database: read,
    get_page_comments: read, find_page: read,
    create_database_item: write, update_database_item: write, createPage: write, append_to_page: write,
    archive_database_item: write, add_comment: write,
  },
  github: {
    get_repository: read, search_repositories: read, list_commits: read, list_tags: read,
    list_branches: read, get_file_contents: read, get_issue: read, list_issues: read, search_issues: read,
    get_pull_request: read, list_pull_requests: read,
    create_issue: write, update_issue: write, add_comment_to_issue: write,
  },
}

export function publicOperation(integration: string, action: string): Operation | undefined {
  // Own-property checks also reject JavaScript prototype names as actions/integrations.
  const actions = Object.hasOwn(OPENAI_PUBLIC_OPERATIONS, integration) ? OPENAI_PUBLIC_OPERATIONS[integration] : undefined
  return actions && Object.hasOwn(actions, action) ? actions[action] : undefined
}

export function publicOperationAnnotations(integration: string, action: string, title: string) {
  const operation = publicOperation(integration, action)
  if (!operation) throw new Error('Operation is unavailable in this connector profile')
  return { title, readOnlyHint: operation.readOnly, destructiveHint: operation.destructive,
    openWorldHint: operation.openWorld, idempotentHint: operation.readOnly }
}

/** Keep readable names where possible without renaming stored aliases.
 * Workspace integration IDs survive tool resync; generated tool-row IDs do not.
 * This reviewed inventory has action names at most 26 chars (enforced in tests).
 */
export function publicToolName(tool: { sourceWorkspaceIntegrationId: string | null; integrationAlias: string; actionName: string }): string {
  const readable = `${tool.integrationAlias}__${tool.actionName}`
  if (readable.length <= 64 && !tool.integrationAlias.includes('__') && !tool.actionName.includes('__')) return readable
  if (!tool.sourceWorkspaceIntegrationId || tool.actionName.length > 26) throw new Error('Unsupported public tool identifier')
  return `wvz_${tool.sourceWorkspaceIntegrationId.replaceAll('-', '')}__${tool.actionName}`
}

/** Ignore stale sync rows and legacy manually-bound credentials in this new profile.
 * Existing custom connections continue to use their original tool resolution.
 */
export async function loadPublicServerTools(db: Database, server: McpServer): Promise<McpServerTool[]> {
  if (!server.workspaceId) return []
  const rows = await db.select({ tool: mcpServerTools, enabledActions: workspaceIntegrations.enabledActions })
    .from(mcpServerTools).innerJoin(workspaceIntegrations, and(
      eq(workspaceIntegrations.id, mcpServerTools.sourceWorkspaceIntegrationId),
      eq(workspaceIntegrations.workspaceId, server.workspaceId),
      eq(workspaceIntegrations.integrationName, mcpServerTools.integrationName),
      eq(workspaceIntegrations.alias, mcpServerTools.integrationAlias),
    )).where(eq(mcpServerTools.mcpServerId, server.id)).orderBy(mcpServerTools.sortOrder)
  return rows.filter(({ tool, enabledActions }) => publicOperation(tool.integrationName, tool.actionName)
    && (enabledActions === null || (Array.isArray(enabledActions) && enabledActions.includes(tool.actionName))))
    .map(row => row.tool)
}

export async function publicToolStillEnabled(db: Database, server: McpServer, tool: McpServerTool): Promise<boolean> {
  return (await loadPublicServerTools(db, server)).some(current => current.id === tool.id
    && current.integrationAlias === tool.integrationAlias && current.actionName === tool.actionName
    && current.integrationName === tool.integrationName && current.sourceWorkspaceIntegrationId === tool.sourceWorkspaceIntegrationId)
}

export function acceptsMcpRefreshPrefix(issuedBy: string | null, token: string): boolean {
  if (issuedBy === OPENAI_PUBLIC_REFRESH_ISSUER) return token.startsWith(OPENAI_PUBLIC_REFRESH_PREFIX)
  return !issuedBy?.startsWith('mcp_openai_public_') && token.startsWith('mcpr_')
}
