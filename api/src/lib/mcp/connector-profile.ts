import { and, eq, isNull } from 'drizzle-orm'
import {
  endUsers,
  mcpConnectorProfiles,
  mcpServers,
  members,
  organizations,
  sessions,
  workspaces,
  type Database,
  type McpConnectorProfile,
  type McpServer,
  type EndUser,
  type Workspace,
} from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced, QuotaExceededError } from '@weavz/core/billing'
import type { Runtime } from '@weavz/core/providers'
import { getSetupTemplate } from '../templates/definitions'
import { applySetupTemplate } from '../templates/apply'
import { syncAllWorkspaceIntegrationsToServer } from '../workspace-sync'
import { CONNECTOR_CODE_MODE_APPROVAL_WAIT_SECONDS_DEFAULT } from './settings'
import { createCodeModeSandboxClient } from '../sandbox/clients'
import { replenishCodeModeSandboxPool } from '../sandbox/code-mode-pool'
import { enqueueBillingQuotaResultWarning } from '../billing/limit-warnings'
import { withEndUserAdmission } from '../end-users/ensure-external'
import { claimWorkspaceMcpEndpoint, ensureWorkspaceMcpServer } from './workspace-server'
import { allowsOAuth } from './auth-mode'
import { findAuthenticatedWorkspaceEndUser } from '../end-users/authenticated'

export class McpWorkspaceAccessError extends Error {
  constructor(message: string, public status: 403 | 409 = 403) { super(message) }
}

export const MCP_CONNECTOR_RESOURCE_PATH = '/mcp/weavz'
export const MCP_CONNECTOR_TEMPLATE_ID = 'weavz-agent-starter'

export type McpConnectorProvider = 'claude' | 'chatgpt' | 'cursor' | 'cli' | 'custom' | 'openai_public'

export type McpConnectorProfileBundle = {
  profile: McpConnectorProfile
  server: McpServer
  endUser: EndUser
  workspace: Workspace
}

export type McpConnectorWorkspaceChoice = {
  workspaceId: string
  workspaceName: string
  workspaceSlug: string
  orgId: string
  orgName: string
  orgSlug: string | null
}

function connectorMcpSettings(provider: McpConnectorProvider) {
  return {
    codeMode: {
      approvalWaitSeconds: CONNECTOR_CODE_MODE_APPROVAL_WAIT_SECONDS_DEFAULT,
    },
    mcpApp: {
      enabled: true,
    },
    connector: {
      enabled: true,
      provider,
    },
  }
}

function scheduleConnectorSandboxPrewarm(runtime: Runtime, server: McpServer): void {
  const sandboxClient = createCodeModeSandboxClient(runtime.config)
  if (!sandboxClient) return

  const prewarm = replenishCodeModeSandboxPool(sandboxClient, runtime, server)
    .catch(error => console.error('[MCP] Connector CODE sandbox prewarm failed:', error))
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(prewarm)
}

function isUniqueConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /unique|duplicate/i.test(message)
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
}

export function mcpConnectorResourceUrl(publicUrl: string): string {
  return `${publicUrl.replace(/\/$/, '')}${MCP_CONNECTOR_RESOURCE_PATH}`
}

export function isMcpConnectorResource(resource: string | null | undefined, publicUrl?: string): boolean {
  if (!resource) return false
  try {
    const url = new URL(resource)
    if (url.pathname !== MCP_CONNECTOR_RESOURCE_PATH) return false
    return publicUrl ? url.origin === new URL(publicUrl).origin : true
  } catch {
    return resource.endsWith(MCP_CONNECTOR_RESOURCE_PATH)
  }
}

export function inferMcpConnectorProvider(redirectUri?: string | null, clientId?: string | null): McpConnectorProvider {
  const raw = `${redirectUri || ''} ${clientId || ''}`.toLowerCase()
  if (raw.includes('weavz-cli') || raw.includes('weavz_cli') || raw.includes('wvz-cli')) return 'cli'
  if (raw.includes('claude') || raw.includes('anthropic')) return 'claude'
  if (raw.includes('chatgpt') || raw.includes('openai')) return 'chatgpt'
  if (raw.includes('cursor') || raw.includes('anysphere')) return 'cursor'
  return 'custom'
}

export function isMcpConnectorServer(server: Pick<McpServer, 'settings'> & Partial<Pick<McpServer, 'isCanonical'>> | null | undefined): boolean {
  const settings = server?.settings as { connector?: { enabled?: boolean } } | null | undefined
  return server?.isCanonical === true || settings?.connector?.enabled === true
}

export function isMcpAppEnabled(server: Pick<McpServer, 'settings'> | null | undefined): boolean {
  const settings = server?.settings as {
    mcpApp?: { enabled?: boolean }
    connector?: { enabled?: boolean }
  } | null | undefined
  return settings?.mcpApp?.enabled === true || settings?.connector?.enabled === true
}

async function loadMcpConnectorProfileBundle(
  db: Database,
  profile: McpConnectorProfile,
): Promise<McpConnectorProfileBundle | null> {
  const [[server], [endUser], [workspace]] = await Promise.all([
    db.select().from(mcpServers).where(eq(mcpServers.id, profile.mcpServerId)).limit(1),
    db.select().from(endUsers).where(eq(endUsers.id, profile.endUserId)).limit(1),
    db.select().from(workspaces).where(eq(workspaces.id, profile.workspaceId)).limit(1),
  ])
  if (!server || !endUser || !workspace
    || server.orgId !== profile.orgId || workspace.orgId !== profile.orgId || endUser.orgId !== profile.orgId
    || server.workspaceId !== profile.workspaceId || endUser.workspaceId !== profile.workspaceId
    || endUser.authUserId !== profile.authUserId) return null
  return { profile, server, endUser, workspace }
}

export async function loadMcpConnectorProfileForWorkspace(
  db: Database,
  input: {
    provider: McpConnectorProvider
    authUserId: string
    resource: string
    workspaceId: string
  },
): Promise<McpConnectorProfileBundle | null> {
  const [profile] = await db.select().from(mcpConnectorProfiles)
    .where(and(
      eq(mcpConnectorProfiles.provider, input.provider),
      eq(mcpConnectorProfiles.authUserId, input.authUserId),
      eq(mcpConnectorProfiles.resource, input.resource),
      eq(mcpConnectorProfiles.workspaceId, input.workspaceId),
    ))
    .limit(1)
  return profile ? loadMcpConnectorProfileBundle(db, profile) : null
}

export async function listMcpConnectorWorkspaceChoices(
  db: Database,
  authUserId: string,
): Promise<McpConnectorWorkspaceChoice[]> {
  const rows = await db.select({
    workspaceId: workspaces.id,
    workspaceName: workspaces.name,
    workspaceSlug: workspaces.slug,
    orgId: organizations.id,
    orgName: organizations.name,
    orgSlug: organizations.slug,
  }).from(members)
    .innerJoin(organizations, eq(members.organizationId, organizations.id))
    .innerJoin(workspaces, eq(workspaces.orgId, organizations.id))
    .where(and(
      eq(members.userId, authUserId),
      isNull(workspaces.suspendedAt),
    ))
    .orderBy(organizations.name, workspaces.name)

  return rows
}

async function uniqueOrgSlug(db: Database, base: string): Promise<string> {
  const cleaned = slugify(base).slice(0, 38) || 'weavz-agent'
  for (let index = 0; index < 50; index += 1) {
    const suffix = index === 0 ? randomHex(3) : `${randomHex(2)}-${index + 1}`
    const candidate = `${cleaned}-${suffix}`.slice(0, 50)
    const [existing] = await db.select({ id: organizations.id }).from(organizations)
      .where(eq(organizations.slug, candidate))
      .limit(1)
    if (!existing) return candidate
  }
  return `weavz-agent-${randomHex(8)}`.slice(0, 50)
}

export async function ensureMcpConnectorProfile(
  runtime: Runtime,
  input: {
    provider: McpConnectorProvider
    authUserId: string
    userEmail?: string | null
    userName?: string | null
    sessionId?: string | null
    resource?: string
    workspaceId?: string | null
    forceNewWorkspace?: boolean
  },
): Promise<McpConnectorProfileBundle> {
  const { db } = runtime
  const resource = input.resource || mcpConnectorResourceUrl(runtime.config.publicUrl)

  if (input.workspaceId) {
    return ensureMcpConnectorProfileForWorkspace(runtime, {
      provider: input.provider,
      authUserId: input.authUserId,
      userEmail: input.userEmail,
      userName: input.userName,
      sessionId: input.sessionId,
      resource,
      workspaceId: input.workspaceId,
    })
  }

  if (!input.forceNewWorkspace) {
    const [existingProfile] = await db.select().from(mcpConnectorProfiles)
      .where(and(
        eq(mcpConnectorProfiles.provider, input.provider),
        eq(mcpConnectorProfiles.authUserId, input.authUserId),
        eq(mcpConnectorProfiles.resource, resource),
      ))
      .limit(1)
    if (existingProfile) {
      const existing = await loadMcpConnectorProfileBundle(db, existingProfile)
      if (existing) return existing
    }
  }

  const bundle = await db.transaction(async (tx) => {
    const txDb = tx as unknown as Database
    const txRuntime = { ...runtime, db: txDb } as Runtime
    const template = getSetupTemplate(MCP_CONNECTOR_TEMPLATE_ID)
    if (!template) throw new Error(`Missing setup template: ${MCP_CONNECTOR_TEMPLATE_ID}`)

    const displayName = input.userName?.trim() || input.userEmail?.split('@')[0] || 'Weavz user'
    const orgName = `${displayName}'s Agent Workspace`
    const orgSlug = await uniqueOrgSlug(txDb, orgName)
    const orgId = crypto.randomUUID()

    await txDb.insert(organizations).values({
      id: orgId,
      name: orgName,
      slug: orgSlug,
      metadata: JSON.stringify({ source: 'mcp_connector', provider: input.provider }),
    })

    await txDb.insert(members).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: input.authUserId,
      role: 'owner',
    })

    if (input.sessionId) {
      await txDb.update(sessions)
        .set({ activeOrganizationId: orgId, updatedAt: new Date() })
        .where(eq(sessions.id, input.sessionId))
    }

    const suffix = randomHex(2)
    const applied = await applySetupTemplate({
      orgId,
      userId: input.authUserId,
      runtime: txRuntime,
      template,
      workspaceName: 'Weavz Agent Workspace',
      workspaceSlug: `weavz-agent-workspace-${suffix}`,
      createMcpServer: true,
      mcpServerName: 'Weavz Agent MCP',
      endUserAccess: 'open',
      createApprovalPolicies: false,
    })

    if (!applied.mcpServer) throw new Error('Connector setup did not create an MCP server')

    const [workspace] = await txDb.select().from(workspaces)
      .where(eq(workspaces.id, applied.workspace.id))
      .limit(1)
    if (!workspace) throw new Error('Connector workspace was not created')

    const [endUser] = await txDb.insert(endUsers).values({
      orgId,
      workspaceId: workspace.id,
      externalId: `connector:${input.provider}:${input.authUserId}`,
      authUserId: input.authUserId,
      displayName,
      email: input.userEmail || null,
      metadata: {
        source: 'mcp_connector',
        provider: input.provider,
      },
    }).returning()

    const [server] = await txDb.update(mcpServers)
      .set({
        endUserId: null,
        settings: connectorMcpSettings(input.provider),
        updatedAt: new Date(),
      })
      .where(eq(mcpServers.id, applied.mcpServer.id))
      .returning()
    if (!server) throw new Error('Connector MCP server was not created')

    const [profile] = await txDb.insert(mcpConnectorProfiles).values({
      provider: input.provider,
      authUserId: input.authUserId,
      orgId,
      workspaceId: workspace.id,
      endUserId: endUser.id,
      mcpServerId: server.id,
      resource,
      metadata: {
        source: 'oauth_authorize',
        templateId: MCP_CONNECTOR_TEMPLATE_ID,
      },
    }).returning()

    return { profile, server, endUser, workspace }
  })
  if (input.provider !== 'openai_public') scheduleConnectorSandboxPrewarm(runtime, { ...bundle.server, endUserId: bundle.endUser.id })
  return bundle
}

export async function ensureMcpConnectorProfileForWorkspace(
  runtime: Runtime,
  input: {
    provider: McpConnectorProvider
    authUserId: string
    userEmail?: string | null
    userName?: string | null
    sessionId?: string | null
    resource?: string
    workspaceId: string
  },
): Promise<McpConnectorProfileBundle> {
  const { db } = runtime
  const resource = input.resource || mcpConnectorResourceUrl(runtime.config.publicUrl)

  const [existingProfile] = await db.select().from(mcpConnectorProfiles)
    .where(and(
      eq(mcpConnectorProfiles.provider, input.provider),
      eq(mcpConnectorProfiles.authUserId, input.authUserId),
      eq(mcpConnectorProfiles.resource, resource),
      eq(mcpConnectorProfiles.workspaceId, input.workspaceId),
    ))
    .limit(1)
  if (existingProfile) {
    const existing = await loadMcpConnectorProfileBundle(db, existingProfile)
    if (existing) return existing
  }

  const [targetWorkspace] = await db.select({ orgId: workspaces.orgId }).from(workspaces)
    .where(eq(workspaces.id, input.workspaceId)).limit(1)
  if (!targetWorkspace) throw new Error('Workspace is not available for this connector.')

  let bundle: McpConnectorProfileBundle
  try {
    bundle = await withEndUserAdmission(db, targetWorkspace.orgId, async (txDb) => {
      const existing = await loadMcpConnectorProfileForWorkspace(txDb, {
        provider: input.provider,
        authUserId: input.authUserId,
        resource,
        workspaceId: input.workspaceId,
      })
      if (existing) return existing

      const [row] = await txDb.select({
        workspace: workspaces,
        organization: organizations,
        member: members,
      }).from(workspaces)
        .innerJoin(organizations, eq(workspaces.orgId, organizations.id))
        .innerJoin(members, eq(members.organizationId, organizations.id))
        .where(and(
          eq(workspaces.id, input.workspaceId),
          eq(members.userId, input.authUserId),
        ))
        .limit(1)
      if (!row || row.organization.id !== targetWorkspace.orgId) {
        throw new Error('Workspace is not available for this connector.')
      }
      const { workspace, organization } = row

      const server = await ensureWorkspaceMcpServer(txDb, {
        orgId: organization.id, workspaceId: workspace.id, createdBy: input.authUserId,
      })
      if (!allowsOAuth(server.authMode) || server.suspendedAt) {
        throw new McpWorkspaceAccessError('This MCP Workspace is unavailable for OAuth. Ask its owner to review its access settings.', 409)
      }
      const existingEndUser = await findAuthenticatedWorkspaceEndUser(txDb, {
        orgId: organization.id, workspaceId: workspace.id, authUserId: input.authUserId,
      })
      const selfSources = ['mcp_oauth_open', 'mcp_oauth', 'mcp_connector', 'dashboard_self']
      const isPreadded = existingEndUser && !selfSources.includes(String(existingEndUser.metadata && typeof existingEndUser.metadata === 'object' && 'source' in existingEndUser.metadata ? existingEndUser.metadata.source : ''))
      if (server.endUserAccess === 'restricted' && !server.allowWorkspaceMembers
        && !isPreadded && existingEndUser?.id !== server.endUserId) {
        throw new McpWorkspaceAccessError('This MCP Workspace requires a pre-added end user. Ask its owner to add your account before connecting.')
      }
      if (!existingEndUser) {
        const quota = await checkResourceQuota(txDb, runtime.cache, organization.id, 'endUsers', undefined, { billingEnabled: isBillingEnforced(runtime.config) })
        enqueueBillingQuotaResultWarning(runtime, { orgId: organization.id, metric: 'endUsers', metricLabel: 'End users', quota })
        if (!quota.allowed) throw new QuotaExceededError('endUsers', quota.current, quota.limit, quota.plan)
      }

      const displayName = input.userName?.trim() || input.userEmail?.split('@')[0] || 'Weavz user'
      const endUser = existingEndUser || (await txDb.insert(endUsers).values({
        orgId: organization.id,
        workspaceId: workspace.id,
        externalId: `connector:${input.provider}:${input.authUserId}`,
        authUserId: input.authUserId,
        displayName,
        email: input.userEmail || null,
        metadata: {
          source: 'mcp_connector',
          provider: input.provider,
        },
      }).returning())[0]

      const template = getSetupTemplate(MCP_CONNECTOR_TEMPLATE_ID)
      if (!template) throw new Error(`Missing setup template: ${MCP_CONNECTOR_TEMPLATE_ID}`)

      await claimWorkspaceMcpEndpoint(txDb, server)
      const [profile] = await txDb.insert(mcpConnectorProfiles).values({
        provider: input.provider,
        authUserId: input.authUserId,
        orgId: organization.id,
        workspaceId: workspace.id,
        endUserId: endUser.id,
        mcpServerId: server.id,
        resource,
        metadata: {
          source: 'oauth_workspace_selection',
          templateId: MCP_CONNECTOR_TEMPLATE_ID,
        },
      }).returning()

      if (input.sessionId) {
        await txDb.update(sessions)
          .set({ activeOrganizationId: organization.id, updatedAt: new Date() })
          .where(eq(sessions.id, input.sessionId))
      }

      return { profile, server, endUser, workspace }
    })
  } catch (error) {
    if (isUniqueConflict(error)) {
      const existing = await loadMcpConnectorProfileForWorkspace(db, {
        provider: input.provider,
        authUserId: input.authUserId,
        resource,
        workspaceId: input.workspaceId,
      })
      if (existing) return existing
    }
    throw error
  }
  if (input.provider !== 'openai_public') scheduleConnectorSandboxPrewarm(runtime, { ...bundle.server, endUserId: bundle.endUser.id })
  return bundle
}
