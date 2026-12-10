import { and, eq, sql } from 'drizzle-orm'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { logActivity } from '@weavz/core/observability'
import type { Runtime } from '@weavz/core/providers'
import { approvalPolicies as approvalPoliciesTable, endUsers, mcpServers, mcpServerTools, users, workspaceIntegrations, workspaces } from '@weavz/core/db'
import type { Database } from '@weavz/core/db'
import { syncAllWorkspaceIntegrationsToServer } from '../workspace-sync'
import type { SetupTemplate } from './definitions'
import { enqueueBillingQuotaResultWarning } from '../billing/limit-warnings'
import { normalizeMcpServerSettings } from '../mcp/settings'

type ApplySetupTemplateInput = {
  orgId: string
  userId?: string
  runtime: Runtime
  template: SetupTemplate
  workspaceName?: string
  workspaceSlug?: string
  createMcpServer?: boolean
  mcpServerName?: string
  endUserAccess?: 'restricted' | 'open'
  mcpAppEnabled?: boolean
  attachCreatorEndUser?: boolean
  createApprovalPolicies?: boolean
}

export class SetupTemplateApplyError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409 | 500,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message)
    this.name = 'SetupTemplateApplyError'
  }
}

export async function applySetupTemplate(input: ApplySetupTemplateInput) {
  const {
    orgId,
    userId,
    runtime,
    template,
    workspaceName = `${template.name} Workspace`,
    workspaceSlug,
    createMcpServer: _legacyCreateMcpServer,
    mcpServerName = template.mcp.name,
    endUserAccess = template.mcp.endUserAccess,
    mcpAppEnabled = false,
    attachCreatorEndUser = false,
    createApprovalPolicies = false,
  } = input
  // Retain the old input for compatibility; every MCP Workspace has an endpoint.
  const createMcpServer = true
  const { db, cache, config } = runtime

  await validateTemplateIntegrations(template)

  const workspaceQuota = await checkResourceQuota(db, cache, orgId, 'workspaces', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'workspaces',
    metricLabel: 'Workspaces',
    quota: workspaceQuota,
  })
  if (!workspaceQuota.allowed) {
    throw new SetupTemplateApplyError(
      403,
      'QUOTA_EXCEEDED',
      `Workspace limit reached (${workspaceQuota.current}/${workspaceQuota.limit} on ${workspaceQuota.plan} plan)`,
      workspaceQuota,
    )
  }

  const { workspace, integrations, createdApprovalPolicies, mcpServer, creatorEndUser, toolCount } = await db.transaction(async transaction => {
    const db: Database = transaction
    const slug = await uniqueWorkspaceSlug(db, orgId, workspaceSlug || slugify(workspaceName))
    const [workspace] = await db.insert(workspaces).values({ orgId, name: workspaceName, slug }).returning()

    const integrations = await db.insert(workspaceIntegrations).values(
      template.integrations.map((integration, index) => ({
        workspaceId: workspace.id,
        integrationName: integration.integrationName,
        alias: integration.alias,
        connectionStrategy: integration.connectionStrategy,
        connectionId: null,
        displayName: integration.displayName,
        enabledActions: null,
        sortOrder: index,
      })),
    ).returning()

    const createdApprovalPolicies = createApprovalPolicies && template.approvalPolicies?.length
      ? await db.insert(approvalPoliciesTable).values(
        template.approvalPolicies.map((policy, index) => ({
          orgId,
          workspaceId: workspace.id,
          name: policy.name,
          description: policy.description,
          enabled: true,
          priority: policy.priority ?? 100 + index,
          sources: policy.sources,
          mcpServerIds: [],
          workspaceIntegrationIds: [],
          integrationAliases: policy.integrationAliases ?? [],
          integrationNames: policy.integrationNames ?? [],
          actionNames: policy.actionNames ?? [],
          connectionStrategies: policy.connectionStrategies ?? [],
          endUserMode: policy.endUserMode ?? 'any',
          decision: policy.decision ?? 'require_approval',
          riskMode: policy.riskMode ?? 'rules',
          rules: policy.rules ?? {},
          approvers: policy.approvers ?? [],
          timeoutSeconds: policy.timeoutSeconds ?? 3600,
          defaultOnTimeout: policy.defaultOnTimeout ?? 'reject',
          reuseWindowSeconds: policy.reuseWindowSeconds ?? null,
          approvalAccessMode: policy.approvalAccessMode ?? 'dashboard_and_hosted_link',
          metadata: { setupTemplateId: template.id },
          createdBy: userId || null,
        })),
      ).returning()
      : []

    let mcpServer: ReturnType<typeof shapeMcpServer> | null = null
    let creatorEndUser: ReturnType<typeof shapeEndUser> | null = null
    let toolCount = 0
    if (createMcpServer) {
      const attachedEndUser = attachCreatorEndUser && userId
        ? await ensureTemplateCreatorEndUser(db, {
            orgId,
            workspaceId: workspace.id,
            userId,
            templateId: template.id,
          })
        : null
      creatorEndUser = attachedEndUser ? shapeEndUser(attachedEndUser) : null

      const [server] = await db.insert(mcpServers).values({
        orgId,
        workspaceId: workspace.id,
        isCanonical: true,
        allowWorkspaceMembers: true,
        name: mcpServerName,
        description: template.mcp.description,
        mode: template.mcp.mode,
        authMode: template.mcp.authMode,
        endUserAccess,
        bearerTokenHash: null,
        createdBy: userId || 'system',
        endUserId: null,
        settings: normalizeMcpServerSettings({
          mcpApp: { enabled: mcpAppEnabled },
        }),
      }).returning()

      await syncAllWorkspaceIntegrationsToServer(db, workspace.id, server.id)
      const [countRow] = await db.select({ total: sql<number>`count(*)::int` })
        .from(mcpServerTools)
        .where(eq(mcpServerTools.mcpServerId, server.id))
      toolCount = countRow?.total ?? 0
      mcpServer = shapeMcpServer(server, runtime.config.publicUrl)
    }
    return { workspace, integrations, createdApprovalPolicies, mcpServer, creatorEndUser, toolCount }
  })

  const logPromise = logActivity(db, {
    orgId,
    type: 'setup.template_applied',
    resourceId: workspace.id,
    status: 'success',
    userId,
    metadata: {
      templateId: template.id,
      integrationCount: integrations.length,
      approvalPolicyCount: createdApprovalPolicies.length,
      mcpServerId: mcpServer?.id ?? null,
      mcpAppEnabled,
      creatorEndUserId: creatorEndUser?.id ?? null,
      toolCount,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return {
    template,
    workspace: {
      ...workspace,
      mcpServer: mcpServer ? {
        id: mcpServer.id, mode: mcpServer.mode, authMode: mcpServer.authMode,
        endUserAccess: mcpServer.endUserAccess, allowWorkspaceMembers: mcpServer.allowWorkspaceMembers,
        mcpEndpoint: mcpServer.mcpEndpoint,
      } : null,
    },
    integrations,
    approvalPolicies: createdApprovalPolicies,
    mcpServer,
    creatorEndUser,
    toolCount,
  }
}

async function validateTemplateIntegrations(template: SetupTemplate) {
  for (const integration of template.integrations) {
    const metadata = await getIntegrationMetadata(integration.integrationName)
    if (!metadata) {
      throw new SetupTemplateApplyError(
        500,
        'TEMPLATE_INVALID',
        `Template '${template.id}' references missing integration '${integration.integrationName}'`,
      )
    }
  }
}

function shapeMcpServer<T extends {
  id: string
  orgId: string
  workspaceId: string | null
  name: string
  description: string | null
  mode: 'TOOLS' | 'CODE'
  authMode: 'oauth' | 'bearer' | 'oauth_and_bearer'
  endUserAccess: 'restricted' | 'open'
  createdBy: string
  endUserId: string | null
  settings?: unknown
  isCanonical?: boolean
  allowWorkspaceMembers?: boolean
  createdAt: Date
  updatedAt: Date
}>(server: T, publicUrl: string) {
  return {
    id: server.id,
    isCanonical: server.isCanonical === true,
    allowWorkspaceMembers: server.allowWorkspaceMembers === true,
    orgId: server.orgId,
    workspaceId: server.workspaceId,
    name: server.name,
    description: server.description,
    mode: server.mode,
    settings: normalizeMcpServerSettings(server.settings),
    authMode: server.authMode,
    endUserAccess: server.endUserAccess,
    auth: { oauthEnabled: true, bearerEnabled: false },
    createdBy: server.createdBy,
    endUserId: server.endUserId,
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
    mcpEndpoint: `${publicUrl}/mcp/srv_${server.id}`,
  }
}

async function ensureTemplateCreatorEndUser(
  db: Database,
  input: {
    orgId: string
    workspaceId: string
    userId: string
    templateId: string
  },
) {
  const [existing] = await db.select().from(endUsers)
    .where(and(
      eq(endUsers.orgId, input.orgId),
      eq(endUsers.workspaceId, input.workspaceId),
      eq(endUsers.authUserId, input.userId),
    ))
    .limit(1)
  if (existing) return existing

  const [user] = await db.select({
    name: users.name,
    email: users.email,
  }).from(users)
    .where(eq(users.id, input.userId))
    .limit(1)

  const displayName = user?.name?.trim() || user?.email?.split('@')[0] || 'Workspace owner'
  const [created] = await db.insert(endUsers).values({
    orgId: input.orgId,
    workspaceId: input.workspaceId,
    externalId: `dashboard:${input.userId}`,
    authUserId: input.userId,
    displayName,
    email: user?.email || null,
    metadata: {
      source: 'setup_template',
      templateId: input.templateId,
    },
  }).returning()

  return created
}

function shapeEndUser<T extends {
  id: string
  workspaceId: string
  externalId: string | null
  authUserId: string | null
  displayName: string | null
  email: string | null
  metadata?: unknown
  createdAt: Date
  updatedAt: Date
}>(user: T) {
  return {
    id: user.id,
    workspaceId: user.workspaceId,
    externalId: user.externalId || user.authUserId || user.id,
    displayName: user.displayName,
    email: user.email,
    metadata: user.metadata || null,
    type: user.authUserId ? 'member' as const : 'external' as const,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

async function uniqueWorkspaceSlug(db: Database, orgId: string, rawBase: string) {
  const base = slugify(rawBase).slice(0, 42) || 'workspace'
  for (let index = 0; index < 100; index += 1) {
    const candidate = index === 0 ? base : `${base}-${index + 1}`.slice(0, 50)
    const [existing] = await db.select({ id: workspaces.id }).from(workspaces)
      .where(and(eq(workspaces.orgId, orgId), eq(workspaces.slug, candidate)))
      .limit(1)
    if (!existing) return candidate
  }
  throw new SetupTemplateApplyError(409, 'DUPLICATE', 'Could not find an available workspace slug')
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
}
