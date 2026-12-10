import type { ApprovalRequest } from '@weavz/core/approvals'
import type { Runtime } from '@weavz/core/providers'
import { approvalPolicies, endUsers, mcpServers, workspaces } from '@weavz/core/db'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { eq } from 'drizzle-orm'
import { createWebhookDelivery } from '../webhooks/delivery'
import type { QueueObservabilityMetadata } from '../queue/queues'

const APPROVAL_WEBHOOK_SIGNING_SECRET = 'APPROVAL_WEBHOOK_SIGNING_SECRET'

export type ApprovalLifecycleWebhookEvent =
  | 'approval.requested'
  | 'approval.approved'
  | 'approval.rejected'
  | 'approval.canceled'
  | 'approval.expired'

interface WebhookApprover {
  type: 'webhook'
  webhookUrl: string
}

export interface ApprovalLifecycleWebhookOptions {
  hostedApprovalUrl?: string
  apiBaseUrl?: string
  context?: Record<string, unknown>
  receipt?: { id: string; expiresAt: Date } | null
  reason?: string
  metadata?: Record<string, unknown>
  observability?: QueueObservabilityMetadata
}

function isWebhookApprover(value: unknown): value is WebhookApprover {
  return typeof value === 'object'
    && value !== null
    && (value as WebhookApprover).type === 'webhook'
    && typeof (value as WebhookApprover).webhookUrl === 'string'
}

export function extractWebhookApprovers(approverSpec: unknown): WebhookApprover[] {
  if (!Array.isArray(approverSpec)) return []
  const seen = new Set<string>()
  const approvers: WebhookApprover[] = []
  for (const approver of approverSpec) {
    if (!isWebhookApprover(approver) || seen.has(approver.webhookUrl)) continue
    seen.add(approver.webhookUrl)
    approvers.push({ type: 'webhook', webhookUrl: approver.webhookUrl })
  }
  return approvers
}

export function buildApprovalWebhookPayload(
  eventType: ApprovalLifecycleWebhookEvent,
  request: ApprovalRequest,
  options: ApprovalLifecycleWebhookOptions = {},
) {
  const api = approvalApiUrls(options.apiBaseUrl, request.id)
  const codeRun = codeRunWebhookContext(request.inputPreview, request.id)
  return {
    event: eventType,
    createdAt: new Date().toISOString(),
    approval: {
      id: request.id,
      status: request.status,
      policyId: request.policyId,
      orgId: request.orgId,
      workspaceId: request.workspaceId,
      endUserId: request.endUserId,
      source: request.source,
      mcpServerId: request.mcpServerId,
      mcpMode: request.mcpMode,
      mcpAuthMode: request.mcpAuthMode,
      integrationName: request.integrationName,
      integrationAlias: request.integrationAlias,
      actionName: request.actionName,
      connectionStrategy: request.connectionStrategy,
      connectionScopeSummary: request.connectionScopeSummary,
      partialIds: request.partialIds,
      enforcedKeys: request.enforcedKeys,
      inputPreview: request.inputPreview,
      redactedPaths: request.redactedPaths,
      riskScore: request.riskScore,
      riskCategory: request.riskCategory,
      riskReasons: request.riskReasons,
      approvalAccessMode: request.approvalAccessMode,
      approvalUrl: request.approvalUrl,
      hostedApprovalUrl: options.hostedApprovalUrl,
      api,
      codeRun,
      externalCorrelationId: request.externalCorrelationId,
      idempotencyKey: request.idempotencyKey,
      requestedByType: request.requestedByType,
      expiresAt: request.expiresAt.toISOString(),
      decidedAt: request.decidedAt?.toISOString() || null,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
    },
    context: options.context || baseApprovalWebhookContext(request),
    receipt: options.receipt
      ? { id: options.receipt.id, expiresAt: options.receipt.expiresAt.toISOString() }
      : null,
    decision: options.reason || options.metadata
      ? { reason: options.reason, metadata: options.metadata || {} }
      : undefined,
  }
}

function baseApprovalWebhookContext(request: ApprovalRequest) {
  return {
    workspace: request.workspaceId ? { id: request.workspaceId } : null,
    endUser: request.endUserId ? { id: request.endUserId } : null,
    mcpServer: request.mcpServerId
      ? { id: request.mcpServerId, mode: request.mcpMode, authMode: request.mcpAuthMode }
      : null,
    tool: {
      name: `${request.integrationAlias || request.integrationName}__${request.actionName}`,
      integrationName: request.integrationName,
      integrationAlias: request.integrationAlias,
      actionName: request.actionName,
    },
    policy: request.policyId ? { id: request.policyId } : null,
    retry: request.source === 'mcp_code'
      ? { kind: 'resume_code_mode', approvalId: request.id }
      : { kind: 'retry_same_tool_call', idempotencyKey: request.idempotencyKey },
  }
}

function approvalApiUrls(baseUrl: string | undefined, approvalId: string) {
  if (!baseUrl) return undefined
  const detailUrl = new URL(`/api/v1/approvals/${approvalId}`, baseUrl).toString()
  return {
    detailUrl,
    approveUrl: new URL(`/api/v1/approvals/${approvalId}/approve`, baseUrl).toString(),
    rejectUrl: new URL(`/api/v1/approvals/${approvalId}/reject`, baseUrl).toString(),
    cancelUrl: new URL(`/api/v1/approvals/${approvalId}/cancel`, baseUrl).toString(),
  }
}

function codeRunWebhookContext(inputPreview: unknown, approvalId: string) {
  if (
    !inputPreview
    || typeof inputPreview !== 'object'
    || (inputPreview as { type?: unknown }).type !== 'mcp_code_batch_run'
  ) {
    return undefined
  }

  const preview = inputPreview as Record<string, unknown>
  return {
    type: 'mcp_code_batch_run',
    codeRunId: typeof preview.codeRunId === 'string' ? preview.codeRunId : undefined,
    serverId: typeof preview.serverId === 'string' ? preview.serverId : undefined,
    serverName: typeof preview.serverName === 'string' ? preview.serverName : undefined,
    workspaceId: typeof preview.workspaceId === 'string' ? preview.workspaceId : null,
    codeHash: typeof preview.codeHash === 'string' ? preview.codeHash : undefined,
    toolSurfaceHash: typeof preview.toolSurfaceHash === 'string' ? preview.toolSurfaceHash : undefined,
    intentSummary: typeof preview.intentSummary === 'string' ? preview.intentSummary : undefined,
    impactSummary: Array.isArray(preview.impactSummary) ? preview.impactSummary : [],
    predictedTools: Array.isArray(preview.predictedTools) ? preview.predictedTools : [],
    approvalRequiredTools: Array.isArray(preview.approvalRequiredTools) ? preview.approvalRequiredTools : [],
    approvalGroups: Array.isArray(preview.approvalGroups) ? preview.approvalGroups : [],
    analysisConfidence: typeof preview.analysisConfidence === 'string' ? preview.analysisConfidence : undefined,
    dynamicSignals: Array.isArray(preview.dynamicSignals) ? preview.dynamicSignals : [],
    externalDomains: Array.isArray(preview.externalDomains) ? preview.externalDomains : [],
    storageIndicators: Array.isArray(preview.storageIndicators) ? preview.storageIndicators : [],
    continuation: {
      tool: 'weavz_execute',
      arguments: { approvalId },
    },
  }
}

async function buildApprovalWebhookContext(runtime: Runtime, request: ApprovalRequest) {
  const base = baseApprovalWebhookContext(request)
  const [workspace, endUser, mcpServer, policy, integrationMetadata] = await Promise.all([
    request.workspaceId
      ? runtime.db.select({
          id: workspaces.id,
          name: workspaces.name,
          slug: workspaces.slug,
        }).from(workspaces).where(eq(workspaces.id, request.workspaceId)).limit(1).then(rows => rows[0]).catch(() => null)
      : Promise.resolve(null),
    request.endUserId
      ? runtime.db.select({
          id: endUsers.id,
          externalId: endUsers.externalId,
          displayName: endUsers.displayName,
          email: endUsers.email,
        }).from(endUsers).where(eq(endUsers.id, request.endUserId)).limit(1).then(rows => rows[0]).catch(() => null)
      : Promise.resolve(null),
    request.mcpServerId
      ? runtime.db.select({
          id: mcpServers.id,
          name: mcpServers.name,
          mode: mcpServers.mode,
          authMode: mcpServers.authMode,
        }).from(mcpServers).where(eq(mcpServers.id, request.mcpServerId)).limit(1).then(rows => rows[0]).catch(() => null)
      : Promise.resolve(null),
    request.policyId
      ? runtime.db.select({
          id: approvalPolicies.id,
          name: approvalPolicies.name,
          metadata: approvalPolicies.metadata,
        }).from(approvalPolicies).where(eq(approvalPolicies.id, request.policyId)).limit(1).then(rows => rows[0]).catch(() => null)
      : Promise.resolve(null),
    getIntegrationMetadata(request.integrationName).catch(() => null),
  ])
  const actionMetadata = integrationMetadata?.actions?.[request.actionName]

  return {
    ...base,
    workspace: workspace || base.workspace,
    endUser: endUser || base.endUser,
    mcpServer: mcpServer || base.mcpServer,
    tool: {
      ...(base.tool as Record<string, unknown>),
      integrationDisplayName: integrationMetadata?.displayName,
      integrationLogoUrl: integrationMetadata?.logoUrl,
      actionDisplayName: actionMetadata?.displayName,
      actionDescription: actionMetadata?.description,
    },
    policy: policy || base.policy,
  }
}

export async function deliverApprovalLifecycleWebhooks(
  runtime: Runtime,
  request: ApprovalRequest,
  eventType: ApprovalLifecycleWebhookEvent,
  options: ApprovalLifecycleWebhookOptions = {},
): Promise<void> {
  const approvers = extractWebhookApprovers(request.approverSpec)
  if (approvers.length === 0) return

  const payload = buildApprovalWebhookPayload(eventType, request, {
    ...options,
    apiBaseUrl: options.apiBaseUrl || runtime.config.publicUrl,
    context: options.context || await buildApprovalWebhookContext(runtime, request),
  })
  const signing = runtime.config.signingSecrets?.[APPROVAL_WEBHOOK_SIGNING_SECRET]
    ? { secretName: APPROVAL_WEBHOOK_SIGNING_SECRET }
    : undefined

  await Promise.all(approvers.map(async (approver) => {
    const delivery = await createWebhookDelivery(runtime, {
      orgId: request.orgId,
      resourceType: 'approval_request',
      resourceId: request.id,
      callbackUrl: approver.webhookUrl,
      eventType,
      payload,
      headers: {
        'X-Weavz-Approval': request.id,
      },
      signing,
      observability: options.observability,
    })
    await delivery.deliveryPromise
  }))
}
