import { OPENAI_PUBLIC_REQUESTER, publicOperation, type McpConnectorAccessProfile } from './public-profile'
import { and, eq } from 'drizzle-orm'
import { workspaceIntegrations, type Database, type McpServer, type McpServerTool } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { logActivity, type Logger, type ObservabilityContext } from '@weavz/core/observability'
import {
  consumeMatchingApprovalReceipt,
  approvalAccessModeAllowsDashboard,
  approvalAccessModeAllowsHostedLinks,
  createApprovalInputHash,
  createApprovalInputPreview,
  createApprovalRequest,
  evaluateApprovalPolicies,
  findPendingApprovalRequest,
  generateStableApprovalLinkToken,
  hostedApprovalUrlForRequest,
  loadCandidateApprovalPolicies,
  normalizeApprovalAccessMode,
} from '@weavz/core/approvals'
import { deliverApprovalLifecycleWebhooks } from '../approvals/webhook-delivery'
import { hostedApprovalUrlForPendingRequest } from '../approvals/links'
import { recordOperationSpan } from '../observability/spans'
import type { CodeRunActionGrant, CodeRunApprovalInput } from './code-approval-plan'
import { buildApprovalRequiredPresentation, formatApprovalRequiredText } from './presentation'

export type McpApprovalToolResult = {
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text: string }>
  isError?: boolean
  _meta?: Record<string, unknown>
}

export interface McpApprovalInputContext {
  input: Record<string, unknown>
  partialIds: string[]
  enforcedKeys: string[]
}

export interface McpApprovalGateOptions {
  source?: string
  connectorProfile?: McpConnectorAccessProfile
  observability?: ObservabilityContext
  logger?: Logger
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  mcpMode: 'TOOLS' | 'CODE'
  idempotencyKey?: string | null
  approvedPolicyIds?: string[]
  approvedCodeRunActionGrants?: CodeRunActionGrant[]
  approvedCodeRunApprovalId?: string
  codeRunCode?: string
  codeRunApprovalInput?: CodeRunApprovalInput
}

function codeRunGrantMatchesContext(
  grant: CodeRunActionGrant,
  policyId: string,
  context: {
    integrationName: string
    integrationAlias?: string | null
    actionName: string
  },
): boolean {
  return grant.policyId === policyId
    && grant.integrationName === context.integrationName
    && grant.actionName === context.actionName
    && (grant.integrationAlias || null) === (context.integrationAlias || null)
}

function approvedPolicyCoversMcpAction(
  policyId: string,
  context: {
    integrationName: string
    integrationAlias?: string | null
    actionName: string
  },
  options: McpApprovalGateOptions,
): boolean {
  if (!options.approvedPolicyIds?.includes(policyId)) return false
  if (options.mcpMode !== 'CODE') return true
  return (options.approvedCodeRunActionGrants || [])
    .some(grant => codeRunGrantMatchesContext(grant, policyId, context))
}

function approvalRequiredToolResult(
  request: {
    id: string
    policyId?: string | null
    approvalUrl: string | null
    expiresAt: Date
    idempotencyKey: string | null
    approvalAccessMode?: string | null
  },
  options: { hostedApprovalUrl?: string | null } = {},
): McpApprovalToolResult {
  const hostedApprovalUrl = options.hostedApprovalUrl || null
  const dashboardUrl = approvalAccessModeAllowsDashboard(request.approvalAccessMode)
    ? request.approvalUrl || null
    : null
  const approvalUrl = hostedApprovalUrl || dashboardUrl

  const payload = {
    status: 'approval_required' as const,
    approval_url: approvalUrl,
    approval: {
      id: request.id,
      ...(request.policyId ? { policyId: request.policyId } : {}),
      approvalAccessMode: normalizeApprovalAccessMode(request.approvalAccessMode),
      approvalUrl,
      ...(hostedApprovalUrl ? { hostedApprovalUrl } : {}),
      ...(dashboardUrl ? { dashboardUrl } : {}),
      expiresAt: request.expiresAt.toISOString(),
      retry: { idempotencyKey: request.idempotencyKey },
    },
    message: 'This tool call needs approval before Weavz can execute it. Open the approval URL, then retry the same tool call with the same input.',
  }
  const presentation = buildApprovalRequiredPresentation(payload)

  return {
    structuredContent: presentation,
    content: [{ type: 'text', text: formatApprovalRequiredText(presentation) }],
    isError: false,
  }
}

export async function evaluateMcpActionApproval(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  tool: McpServerTool,
  inputContext: McpApprovalInputContext,
  options: McpApprovalGateOptions,
): Promise<McpApprovalToolResult | null> {
  let workspaceIntegration: typeof workspaceIntegrations.$inferSelect | null = null
  if (tool.sourceWorkspaceIntegrationId && mcpServer.workspaceId) {
    const [pi] = await db.select().from(workspaceIntegrations)
      .where(and(
        eq(workspaceIntegrations.id, tool.sourceWorkspaceIntegrationId),
        eq(workspaceIntegrations.workspaceId, mcpServer.workspaceId),
        eq(workspaceIntegrations.integrationName, tool.integrationName),
      ))
      .limit(1)
    workspaceIntegration = pi || null
  }

  const source = options.source === 'playground' ? 'playground' as const : options.mcpMode === 'CODE' ? 'mcp_code' as const : 'mcp_tools' as const
  const requestedByType = options.connectorProfile ? OPENAI_PUBLIC_REQUESTER : source === 'playground'
    ? 'dashboard'
    : `mcp_${options.mcpAuthMethod || 'bearer'}`
  const approvalContext = {
    orgId: mcpServer.orgId,
    workspaceId: mcpServer.workspaceId || null,
    endUserId: mcpServer.endUserId || null,
    source,
    mcpServerId: mcpServer.id,
    mcpMode: options.mcpMode,
    mcpAuthMode: mcpServer.authMode,
    workspaceIntegrationId: tool.sourceWorkspaceIntegrationId || null,
    integrationName: tool.integrationName,
    integrationAlias: tool.integrationAlias || null,
    actionName: tool.actionName,
    connectionStrategy: workspaceIntegration?.connectionStrategy || null,
    connectionScopeSummary: workspaceIntegration?.connectionStrategy || null,
    partialIds: inputContext.partialIds,
    enforcedKeys: inputContext.enforcedKeys,
    input: inputContext.input,
    idempotencyKey: options.idempotencyKey || null,
    requestedByType,
    requestedById: mcpServer.endUserId || mcpServer.id,
  }
  const triggeredAction = {
    integrationName: tool.integrationName,
    integrationAlias: tool.integrationAlias,
    actionName: tool.actionName,
    input: inputContext.input,
  }
  const codeRunApprovalInput = options.mcpMode === 'CODE' && options.codeRunApprovalInput
    ? { ...options.codeRunApprovalInput, triggeredAction }
    : options.mcpMode === 'CODE' && options.codeRunCode
      ? { type: 'mcp_code_batch_run', code: options.codeRunCode, triggeredAction }
      : null
  const requestContext = codeRunApprovalInput
    ? { ...approvalContext, input: codeRunApprovalInput }
    : approvalContext

  const candidatePolicies = await loadCandidateApprovalPolicies(db, approvalContext)
  const approvalEvaluation = evaluateApprovalPolicies(candidatePolicies, approvalContext)

  if (approvalEvaluation.decision === 'block') {
    const policy = approvalEvaluation.matchedPolicy
    const payload = {
      status: 'blocked',
      reason: `Blocked by approval policy${policy ? `: ${policy.name}` : ''}.`,
      suggested_fix: options.mcpMode === 'CODE'
        ? 'Split the Code Mode run into smaller steps, remove the blocked side effect, or change the approval policy before retrying.'
        : 'Remove this side effect, choose a different configured alias/action, or change the approval policy before retrying.',
      blocked_tool: {
        integrationName: tool.integrationName,
        integrationAlias: tool.integrationAlias,
        actionName: tool.actionName,
      },
      ...(policy ? { policy: { id: policy.id, name: policy.name } } : {}),
    }
    return {
      content: [{
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      }],
      structuredContent: payload,
      isError: true,
    }
  }

  const requiresHumanConfirmation = !!options.connectorProfile && !publicOperation(tool.integrationName, tool.actionName)?.readOnly
  const configuredPolicy = approvalEvaluation.decision === 'require_approval' ? approvalEvaluation.matchedPolicy : undefined
  if (!configuredPolicy && !requiresHumanConfirmation) return null
  if (!options.connectorProfile && configuredPolicy && approvedPolicyCoversMcpAction(configuredPolicy.id, approvalContext, options)) return null
  const policy = options.connectorProfile ? {
    ...(configuredPolicy || { id: 'public-human-confirmation', name: 'Confirm this Weavz operation', enabled: true, priority: 0, decision: 'require_approval' as const }),
    approvalAccessMode: 'dashboard_only' as const,
    defaultOnTimeout: 'reject',
    // No default API/webhook approval. The signed-in initiating user can approve.
    approvers: configuredPolicy?.approvers || [{ type: 'end_user' }],
  } : configuredPolicy!
  const approvalAccessMode = normalizeApprovalAccessMode(policy.approvalAccessMode)

  const inputHash = await createApprovalInputHash(requestContext)
  const consumedReceipt = await consumeMatchingApprovalReceipt(db, requestContext, { inputHash, ...(options.connectorProfile ? { actorType: 'session' } : {}) })
  if (consumedReceipt) {
    const logPromise = logActivity(db, {
      orgId: mcpServer.orgId,
      type: 'approval.consumed',
      integrationName: tool.integrationName,
      actionName: tool.actionName,
      resourceId: consumedReceipt.approvalRequestId,
      status: 'success',
      workspaceId: mcpServer.workspaceId || undefined,
      metadata: {
        approvalReceiptId: consumedReceipt.id,
        integrationAlias: tool.integrationAlias,
        source,
        mcpServerId: mcpServer.id,
      },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
    return null
  }

  const pendingRequest = await findPendingApprovalRequest(db, requestContext, { inputHash })
  if (pendingRequest) {
    const hostedApprovalUrl = await hostedApprovalUrlForPendingRequest(runtime, pendingRequest)
    return approvalRequiredToolResult(pendingRequest, { hostedApprovalUrl })
  }

  const preview = createApprovalInputPreview(requestContext.input, { enforcedKeys: inputContext.enforcedKeys })
  const approvalRequest = await createApprovalRequest(db, requestContext, policy, {
    ...(!configuredPolicy ? { policyId: null } : {}),
    approvalBaseUrl: approvalAccessModeAllowsDashboard(approvalAccessMode)
      ? runtime.config.dashboardUrl || runtime.config.publicUrl
      : undefined,
    hostedApprovalEnabled: !!runtime.config.publicUrl && approvalAccessModeAllowsHostedLinks(approvalAccessMode),
    inputHash,
    preview,
    riskReasons: [...approvalEvaluation.reasons, ...(requiresHumanConfirmation ? ['This public connector requires human confirmation for this operation.'] : [])],
  })
  recordOperationSpan({
    runtime,
    context: options.observability,
    logger: options.logger,
    name: 'weavz.approval.request',
    startedAt: Date.now(),
    attributes: {
      'org.id': mcpServer.orgId,
      'workspace.id': mcpServer.workspaceId,
      'approval.id': approvalRequest.id,
      'approval.policy_id': policy.id,
      'approval.source': source,
      'mcp.server_id': mcpServer.id,
      'mcp.mode': options.mcpMode,
      'mcp.auth_mode': mcpServer.authMode,
      'integration.name': tool.integrationName,
      'integration.alias': tool.integrationAlias,
      'action.name': tool.actionName,
    },
    alwaysExport: true,
  })
  const approvalLinkToken = approvalAccessModeAllowsHostedLinks(approvalRequest.approvalAccessMode)
    && approvalRequest.approvalTokenExpiresAt
    ? await generateStableApprovalLinkToken(runtime.config.encryptionKey, approvalRequest.id, approvalRequest.approvalTokenExpiresAt)
    : undefined
  const hostedApprovalUrl = hostedApprovalUrlForRequest(runtime.config.publicUrl, approvalRequest.id, approvalLinkToken)
  const webhookPromise = deliverApprovalLifecycleWebhooks(runtime, approvalRequest, 'approval.requested', {
    hostedApprovalUrl,
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(webhookPromise)
  else webhookPromise.catch((error) => console.error('[Approvals] Failed to deliver MCP approval.requested webhooks:', error))

  const logPromise = logActivity(db, {
    orgId: mcpServer.orgId,
    type: 'approval.requested',
    integrationName: tool.integrationName,
    actionName: tool.actionName,
    resourceId: approvalRequest.id,
    status: 'success',
    workspaceId: mcpServer.workspaceId || undefined,
    metadata: {
      policyId: policy.id,
      policyName: policy.name,
      integrationAlias: tool.integrationAlias,
      source,
      mcpServerId: mcpServer.id,
      reasons: approvalEvaluation.reasons,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return approvalRequiredToolResult(approvalRequest, { hostedApprovalUrl })
}

export async function evaluateMcpCodeExecutionApproval(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  code: string,
  options: Omit<McpApprovalGateOptions, 'mcpMode'>,
): Promise<McpApprovalToolResult | null> {
  const syntheticTool = {
    id: `code-run:${mcpServer.id}`,
    mcpServerId: mcpServer.id,
    integrationName: 'weavz',
    integrationAlias: 'code_mode',
    actionName: 'weavz_execute',
    sourceWorkspaceIntegrationId: null,
    connectionId: null,
    inputDefaults: null,
    partialIds: null,
    displayName: 'Code Mode execution',
    description: null,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as unknown as McpServerTool

  return evaluateMcpActionApproval(
    db,
    runtime,
    mcpServer,
    syntheticTool,
    {
      input: (options.codeRunApprovalInput || { code }) as unknown as Record<string, unknown>,
      partialIds: [],
      enforcedKeys: [],
    },
    {
      ...options,
      mcpMode: 'CODE',
    },
  )
}
