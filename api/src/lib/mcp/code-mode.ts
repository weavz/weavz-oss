import { approvalRequests, mcpServerTools, workspaceIntegrations } from '@weavz/core/db'
import { withPrepaidCodeSandbox } from '@weavz/core/billing'
import { and, eq, inArray } from 'drizzle-orm'
import { getIntegrationMetadata, type IntegrationMetadata } from '@weavz/core/integrations'
import { evaluateApprovalPolicies, loadCandidateApprovalPolicies, normalizeApprovalAccessMode } from '@weavz/core/approvals'
import {
  generateCodeModeHelpersDeclaration,
  generateIntegrationDeclarations,
  generateToolSummary,
  safeDestinationStubForTool,
  type DeclarationDetail,
} from './codegen'
import { resolveHiddenInputKeysForTools, toolInputVisibilityKey } from './input-visibility'
import { createWeavzApi, executeSandboxCode, type ActionTrace, type CodeApprovalOptions, type SandboxResult } from './sandbox'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { McpServer, McpServerTool } from '@weavz/core/db'
import { assertNoCodeNamespaceCollisions, codeSafeName } from './code-names'
import type { ObservabilityContext } from '@weavz/core/observability'
import { evaluateMcpActionApproval, evaluateMcpCodeExecutionApproval } from './approval-gate'
import { createCodeModeSandboxClient, hasAdvancedSandboxConfig, hasAnyCodeModeSandboxConfig } from '../sandbox/clients'
import { readApprovalStatusChangeSignal } from '../approvals/status-signal'
import { CODE_MODE_SANDBOX_TIMEOUT_MS, parseCodeModeApprovalWaitOverride, resolveCodeModeApprovalWaitSeconds } from './settings'
import {
  buildCodeRunApprovalInput,
  createCodeHash,
  createToolSurfaceHash,
  type CodeRunActionGrant,
  type CodeRunApprovalInput,
  type CodeRunToolPlanItem,
} from './code-approval-plan'
import {
  buildApprovalRequiredPresentation,
  buildLinkPresentationFromOutput,
  formatApprovalRequiredText,
  formatLinksText,
  type McpPresentation,
} from './presentation'
import { DYNAMIC_DASHBOARD_VIEW, formatDashboardText, isDynamicDashboardEnvelope } from '@weavz/dashboard-core'
import { dynamicDashboardPresentationMeta } from './dynamic-dashboard-ui'
import {
  buildMcpDirectActionInfo,
  executeMcpDirectAction,
  resolveDirectActionTool,
  resolveMcpDirectActionOptions,
  validateMcpDirectActionInput,
} from './direct-action'
import { CodeModeProbeError } from './schema-probe'

type CodeModeExecutionStatus = 'executed' | 'not_executed' | 'cached'
type ToolResult = {
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>
  isError?: boolean
  _meta?: Record<string, unknown>
  __weavzExecutionStatus?: CodeModeExecutionStatus
  __weavzSandboxRan?: boolean
  __weavzSandboxDurationMs?: number
  __weavzSandboxTimings?: Record<string, number | undefined>
  __weavzActionsExecuted?: ActionTrace[]
}
type ApprovalRequiredPayload = {
  status: 'approval_required'
  approval: {
    id: string
    policyId?: string
    policyName?: string
    approvalAccessMode?: string
    approvalUrl: string | null
    hostedApprovalUrl?: string | null
    dashboardUrl?: string | null
    expiresAt: string
    retry?: { idempotencyKey?: string | null }
  }
  approvals?: ApprovalRequiredPayload['approval'][]
  approvalGroup?: {
    kind: 'mcp_code_policy_set'
    required: number
    approved: number
    pending: number
    rejected: number
    approvalIds: string[]
    approvedApprovalIds: string[]
    pendingApprovalIds: string[]
    rejectedApprovalIds: string[]
  }
  message?: string
  approval_url?: string | null
  continue_with?: { approvalId: string; waitForApprovalSeconds?: number }
  continuation?: {
    tool: string
    arguments: { approvalId: string; waitForApprovalSeconds?: number; code?: never }
  }
}

type CodeApprovalContinuation = {
  version: 1
  kind: 'mcp_code'
  orgId: string
  mcpServerId: string
  code: string
  codeHash?: string
  toolSurfaceHash?: string
  codeRunApprovalInput?: CodeRunApprovalInput
  timeoutMs: number
  source?: string
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  approval?: ApprovalRequiredPayload['approval']
  approvals?: ApprovalRequiredPayload['approval'][]
  approvalIds?: string[]
  approvedPolicyIds?: string[]
  approvedCodeRunActionGrants?: CodeRunActionGrant[]
  createdAt: string
}

const APPROVAL_CONTINUATION_PREFIX = 'mcp-approval-continuation:'
const APPROVAL_RESULT_PREFIX = 'mcp-approval-result:'
const APPROVAL_RESULT_LOCK_PREFIX = 'mcp-approval-result-lock:'
const APPROVAL_WAIT_FAST_DB_POLL_INTERVAL_MS = 500
const APPROVAL_WAIT_SLOW_DB_POLL_INTERVAL_MS = 1500
const APPROVAL_WAIT_FAST_DB_POLL_WINDOW_MS = 5000
const APPROVAL_WAIT_SIGNAL_POLL_INTERVAL_MS = 250

type PredictedApprovalGroup = NonNullable<CodeRunApprovalInput['approvalGroups']>[number]

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0))]
}

function approvalPayloadsFromPayload(payload: ApprovalRequiredPayload): ApprovalRequiredPayload['approval'][] {
  return payload.approvals?.length ? payload.approvals : [payload.approval]
}

function buildApprovalGroupSummary(approvals: ApprovalRequiredPayload['approval'][], requests: Array<typeof approvalRequests.$inferSelect>) {
  const byId = new Map(requests.map(request => [request.id, request]))
  const approvalIds = uniqueStrings(approvals.map(approval => approval.id))
  const approvedApprovalIds = approvalIds.filter(id => byId.get(id)?.status === 'approved')
  const pendingApprovalIds = approvalIds.filter(id => byId.get(id)?.status === 'pending')
  const rejectedApprovalIds = approvalIds.filter((id) => {
    const status = byId.get(id)?.status
    return status === 'rejected' || status === 'canceled' || status === 'expired'
  })
  return {
    kind: 'mcp_code_policy_set' as const,
    required: approvalIds.length,
    approved: approvedApprovalIds.length,
    pending: pendingApprovalIds.length,
    rejected: rejectedApprovalIds.length,
    approvalIds,
    approvedApprovalIds,
    pendingApprovalIds,
    rejectedApprovalIds,
  }
}

function grantKey(grant: CodeRunActionGrant): string {
  return [
    grant.policyId,
    grant.integrationName,
    grant.integrationAlias || '',
    grant.actionName,
  ].join('\u0000')
}

function uniqueActionGrants(grants: CodeRunActionGrant[]): CodeRunActionGrant[] {
  const seen = new Set<string>()
  const unique: CodeRunActionGrant[] = []
  for (const grant of grants) {
    const key = grantKey(grant)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(grant)
  }
  return unique
}

function actionGrantFromValue(policyId: string, value: unknown): CodeRunActionGrant | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.integrationName !== 'string'
    || typeof item.actionName !== 'string'
  ) {
    return null
  }
  return {
    policyId,
    integrationName: item.integrationName,
    integrationAlias: typeof item.integrationAlias === 'string' ? item.integrationAlias : null,
    actionName: item.actionName,
  }
}

function actionGrantsFromApprovalRequest(request: typeof approvalRequests.$inferSelect): CodeRunActionGrant[] {
  if (!request.policyId) return []
  const preview = request.inputPreview && typeof request.inputPreview === 'object'
    ? request.inputPreview as Record<string, unknown>
    : null
  if (!preview || preview.type !== 'mcp_code_batch_run') return []

  const grants: CodeRunActionGrant[] = []
  const triggeredGrant = actionGrantFromValue(request.policyId, preview.triggeredAction)
  if (triggeredGrant) grants.push(triggeredGrant)

  if (Array.isArray(preview.approvalRequiredTools)) {
    for (const tool of preview.approvalRequiredTools) {
      if (
        tool
        && typeof tool === 'object'
        && (tool as Record<string, unknown>).approvalPolicyId === request.policyId
      ) {
        const grant = actionGrantFromValue(request.policyId, tool)
        if (grant) grants.push(grant)
      }
    }
  }

  return uniqueActionGrants(grants)
}

function actionGrantCoversTool(grant: CodeRunActionGrant, tool: CodeRunToolPlanItem): boolean {
  return grant.policyId === tool.approvalPolicyId
    && grant.integrationName === tool.integrationName
    && grant.integrationAlias === tool.integrationAlias
    && grant.actionName === tool.actionName
}

function approvalGroupCoveredByGrants(group: PredictedApprovalGroup, grants: CodeRunActionGrant[]): boolean {
  return group.tools.length > 0
    && group.tools.every(tool => grants.some(grant => actionGrantCoversTool(grant, tool)))
}

/**
 * Execute code using the CF Sandbox worker when configured, otherwise fall back
 * to the in-process QuickJS sandbox used by local/dev and enterprise Docker.
 */
async function executeCode(
  _db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  code: string,
  timeoutMs = CODE_MODE_SANDBOX_TIMEOUT_MS,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<SandboxResult> {
  const client = createCodeModeSandboxClient(runtime.config)

  if (!client && hasAnyCodeModeSandboxConfig(runtime.config)) {
    throw new Error(
      'Code Mode requires a complete MCP sandbox worker configuration. Set MCP_SANDBOX_WORKER binding or MCP_SANDBOX_WORKER_URL plus MCP_SANDBOX_WORKER_SECRET.'
    )
  }

  if (!client && hasAdvancedSandboxConfig(runtime.config)) {
    throw new Error(
      'Code Mode must use the dedicated MCP sandbox worker. SANDBOX_WORKER is reserved for Advanced Code; configure MCP_SANDBOX_WORKER or MCP_SANDBOX_WORKER_URL plus MCP_SANDBOX_WORKER_SECRET for Code Mode.'
    )
  }

  const executor = client ? (await import('../sandbox/cf-sandbox-executor')).executeCfSandboxCode : null
  // The CF executor reserves once it has acquired its exact physical target.
  if (client && executor) return executor(client, runtime, mcpServer, serverTools, code, timeoutMs, observability, approvalOptions)
  const ctx = { logs: [] as string[], actionsExecuted: [] }
  const weavzApi = client ? null : await createWeavzApi(runtime, mcpServer, serverTools, ctx, observability, approvalOptions)
  const execute = async (boundedTimeoutMs: number) => {
    const result = client && executor
      ? await executor(client, runtime, mcpServer, serverTools, code, boundedTimeoutMs, observability, approvalOptions)
      : await executeSandboxCode(code, weavzApi!, ctx, boundedTimeoutMs)
    // Only a completed worker reply provides measured execution duration. A
    // network error can leave code running until its prepaid hard deadline.
    const confirmed = !client || (typeof result.sandboxDurationMs === 'number' && Number.isFinite(result.sandboxDurationMs))
    return { value: result, completed: confirmed, durationMs: client ? result.sandboxDurationMs : result.duration }
  }
  if (approvalOptions?.source === 'playground' && approvalOptions.mcpAuthMethod === 'dashboard' && !runtime.config.billingCountPlayground) return (await execute(timeoutMs)).value
  return withPrepaidCodeSandbox(runtime, { orgId: mcpServer.orgId, workspaceId: mcpServer.workspaceId, endUserId: mcpServer.endUserId }, timeoutMs, execute)
}

// ============================================================================
// CODE-MODE PROTOCOL HANDLER
// ============================================================================

/**
 * Returns the meta-tools for CODE mode MCP servers.
 */
export function getCodeModeTools(): Array<{
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  annotations: Record<string, unknown>
}> {
  return [
    {
      name: 'weavz_search',
      title: 'Search Weavz tools',
      description:
        'Search available aliases, apps, and actions. Returns alias-first results plus Code Mode workflow guidance. For tasks involving several capabilities, prefer one no-argument discovery call or one broad multi-intent query instead of separate searches per app. Use query, not code; use weavz_execute for JavaScript. If you need declarations for multiple aliases, call weavz_read_api once with aliases: [...]. Follow the returned integration and action descriptions for integration-specific usage rules. Do not call weavz_app for ordinary API discovery.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional broad search filter for aliases, app names, actions, or capabilities such as fetch, file, message, email, model, storage, or KV. Omit for full discovery when a task needs several integrations.',
          },
        },
        required: [],
      },
      outputSchema: codeModeSearchOutputSchema(),
      annotations: {
        title: 'Search Weavz tools',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'weavz_read_api',
      title: 'Read Weavz alias API',
      description:
        'Get TypeScript declarations for one or more aliases discovered by weavz_search. Aliases are the weavz.<alias> namespaces agents execute. Use one batched call with aliases: [...] when you need several APIs. Optionally pass action/actions to return only specific declarations, and detail: "signatures" for compact output. Integration-specific guidance belongs to the returned declarations, action descriptions, and schemas. Do not call weavz_app before reading APIs unless the user asked to open the connector UI.',
      inputSchema: {
        type: 'object',
        properties: {
          alias: {
            type: 'string',
            description: 'Single alias from weavz_search.',
          },
          aliases: {
            type: 'array',
            items: { type: 'string' },
            description: 'Multiple aliases from weavz_search. Use this instead of several separate weavz_read_api calls.',
          },
          action: {
            type: 'string',
            description: 'Optional single action name to include.',
          },
          actions: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional action names to include. Use this to keep declarations focused when you only need a few actions.',
          },
          detail: {
            type: 'string',
            enum: ['full', 'signatures'],
            description: 'Declaration verbosity. Use "signatures" when you only need function/input shapes.',
          },
        },
        required: [],
      },
      outputSchema: codeModeReadApiOutputSchema(),
      annotations: {
        title: 'Read Weavz alias API',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'weavz_action_info',
      title: 'Read Weavz action info',
      description:
        'Return the live input contract for one canonical action id in alias.action form. Use this before direct execution when inputs are unfamiliar. Execution requires a canonical id from weavz_search; never pass natural-language intent text.',
      inputSchema: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'Canonical action id in alias.action form, where action is the safe functionName from weavz_search.',
          },
          input: {
            type: 'object',
            description: 'Optional partial input/context used to resolve dynamic schema fields.',
          },
        },
        required: ['id'],
      },
      outputSchema: codeModeActionInfoOutputSchema(),
      annotations: {
        title: 'Read Weavz action info',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'weavz_action_options',
      title: 'Resolve Weavz action options',
      description:
        'Resolve selectable values for a dropdown property on one canonical action id. Pass refresher values through input when the field depends on other fields.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canonical action id in alias.action form.' },
          property: { type: 'string', description: 'Input property name whose options should be resolved.' },
          input: { type: 'object', description: 'Optional current action input/refresher values.' },
          searchValue: { type: 'string', description: 'Optional option search filter.' },
        },
        required: ['id', 'property'],
      },
      outputSchema: codeModeActionOptionsOutputSchema(),
      annotations: {
        title: 'Resolve Weavz action options',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'weavz_validate_action',
      title: 'Validate Weavz action input',
      description:
        'Validate direct action input against the live Weavz schema, defaults, partials, and hidden/enforced fields before execution.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canonical action id in alias.action form.' },
          input: { type: 'object', description: 'Action input to validate.' },
        },
        required: ['id'],
      },
      outputSchema: codeModeActionValidateOutputSchema(),
      annotations: {
        title: 'Validate Weavz action input',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      name: 'weavz_call_action',
      title: 'Execute Weavz action',
      description:
        'Execute one canonical action id with structured input. Use weavz_action_info and weavz_validate_action for dry-run/explain flows. This tool may create side effects and approval requests; use idempotencyKey for retryable user-approved calls.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Canonical action id in alias.action form.' },
          input: { type: 'object', description: 'Action input object.' },
          idempotencyKey: { type: 'string', description: 'Optional caller-provided key for approval context and safe retry coordination.' },
        },
        required: ['id'],
      },
      outputSchema: codeModeActionExecOutputSchema(),
      annotations: {
        title: 'Execute Weavz action',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    {
      name: 'weavz_execute',
      title: 'Execute Weavz code',
      description:
        'Execute JavaScript code with access to the weavz.* API, or fetch the result of a previously approved Human Gate by passing approvalId. Pass exactly one of code or approvalId; do not pass both. Top-level await and top-level return are supported; return data with `return value` or by leaving a final expression. Use aliases discovered by weavz_search as namespaces, e.g. weavz.<alias>.<action>(). Prefer one Code Mode run for sensible multi-step workflows, and split or expect approval for externally visible side effects. Avoid one execute per small read/action unless the user needs an intermediate result. Follow each integration action description and schema for tool-specific sequencing, safety, batching, and output handling. For generated markdown or prompts, prefer arrays plus `.join("\\n")`, helper functions, and JSON.stringify over nested or escaped backtick template strings. For unfamiliar or dynamic inputs, call weavz.$schema(alias, action, context?), weavz.$validate(alias, action, input), or weavz.$options(alias, action, prop, context?) before uncertain actions.',
      inputSchema: {
        type: 'object',
        description: 'Pass exactly one of code or approvalId.',
        properties: {
          code: {
            type: 'string',
            description: 'JavaScript code to execute. Has access to weavz.* namespace and console.*. Top-level await and top-level return are supported; return data with `return value` or by leaving a final expression. Follow the action descriptions and schemas returned by weavz_read_api for integration-specific sequencing, safety, batching, and output handling. When assembling large strings, avoid fragile nested or escaped backtick templates; use arrays plus `.join("\\n")`, helper functions, or JSON.stringify. Omit when passing approvalId.',
          },
          approvalId: {
            type: 'string',
            description: 'The apr_ approval id returned by an approval_required response. Pass this without code after the user approves the Human Gate.',
          },
          waitForApprovalSeconds: {
            type: 'number',
            description: 'Optional seconds to keep an approvalId continuation call open while the Human Gate is still pending. Defaults to this MCP server setting; maximum is 60 seconds. When an approval_required response includes this value, call the continuation immediately so Weavz can poll while the user approves.',
          },
        },
        required: [],
      },
      outputSchema: codeModeExecuteOutputSchema(),
      annotations: {
        title: 'Execute Weavz code',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
  ]
}

function codeModeSearchOutputSchema() {
  return {
    type: 'object',
    properties: {
      integrations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            alias: { type: 'string' },
            namespace: { type: 'string' },
            displayName: { type: 'string' },
            sourceIntegrationName: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  actionName: { type: 'string' },
                  functionName: { type: 'string' },
                  description: { type: 'string' },
                  hiddenKeys: { type: 'array', items: { type: 'string' } },
                  destination_type: { type: 'string' },
                  destination_stub: { type: 'string' },
                  locked_field: { type: 'string' },
                },
                required: ['actionName', 'functionName', 'hiddenKeys'],
              },
            },
          },
          required: ['alias', 'namespace', 'sourceIntegrationName', 'actions'],
        },
      },
    },
    required: ['integrations'],
  }
}

function codeModeReadApiOutputSchema() {
  return {
    type: 'object',
    properties: {
      detail: { type: 'string', enum: ['full', 'signatures'] },
      aliases: { type: 'array', items: { type: 'string' } },
      actions: { type: 'array', items: { type: 'string' } },
      warnings: { type: 'array', items: { type: 'string' } },
      declarations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            alias: { type: 'string' },
            namespace: { type: 'string' },
            sourceIntegrationName: { type: 'string' },
            code: { type: 'string' },
          },
          required: ['alias', 'namespace', 'sourceIntegrationName', 'code'],
        },
      },
    },
    required: ['detail', 'aliases', 'actions', 'warnings', 'declarations'],
  }
}

function directActionBaseOutputProperties() {
  return {
    status: { type: 'string' },
    id: { type: 'string' },
    alias: { type: 'string' },
    functionName: { type: 'string' },
    actionName: { type: 'string' },
    integrationName: { type: 'string' },
  }
}

function codeModeActionInfoOutputSchema() {
  return {
    type: 'object',
    properties: {
      ...directActionBaseOutputProperties(),
      displayName: { type: 'string' },
      description: { type: 'string' },
      inputSchema: { type: 'object' },
      hiddenKeys: { type: 'array', items: { type: 'string' } },
      enforcedKeys: { type: 'array', items: { type: 'string' } },
      prefilledKeys: { type: 'array', items: { type: 'string' } },
      metadataDefaultKeys: { type: 'array', items: { type: 'string' } },
      partialIds: { type: 'array', items: { type: 'string' } },
      outputSchema: {},
      sampleData: {},
      instructions: { type: 'array', items: { type: 'string' } },
    },
    required: ['status', 'id', 'alias', 'functionName', 'actionName', 'integrationName', 'inputSchema'],
  }
}

function codeModeActionOptionsOutputSchema() {
  return {
    type: 'object',
    properties: {
      ...directActionBaseOutputProperties(),
      property: { type: 'string' },
      disabled: { type: 'boolean' },
      placeholder: { type: 'string' },
      options: { type: 'array', items: { type: 'object' } },
      source: { type: 'string' },
    },
    required: ['status', 'id', 'alias', 'actionName', 'integrationName', 'property', 'options'],
  }
}

function codeModeActionValidateOutputSchema() {
  return {
    type: 'object',
    properties: {
      ...directActionBaseOutputProperties(),
      valid: { type: 'boolean' },
      inputKeys: { type: 'array', items: { type: 'string' } },
      checkedInputKeys: { type: 'array', items: { type: 'string' } },
      hiddenKeys: { type: 'array', items: { type: 'string' } },
      enforcedKeys: { type: 'array', items: { type: 'string' } },
      prefilledKeys: { type: 'array', items: { type: 'string' } },
      metadataDefaultKeys: { type: 'array', items: { type: 'string' } },
      issues: { type: 'array', items: { type: 'object' } },
      schemaIssues: { type: 'array', items: { type: 'object' } },
      error: { type: 'string' },
      schema: { type: 'object' },
    },
    required: ['status', 'id', 'alias', 'actionName', 'integrationName', 'valid', 'inputKeys', 'checkedInputKeys'],
  }
}

function codeModeActionExecOutputSchema() {
  return {
    type: 'object',
    properties: {
      ...directActionBaseOutputProperties(),
      inputKeys: { type: 'array', items: { type: 'string' } },
      output: {},
      approval: { type: 'object' },
      approvals: { type: 'array', items: { type: 'object' } },
      approvalGroup: { type: 'object' },
      links: { type: 'array', items: { type: 'object' } },
      timings: { type: 'object' },
      requestId: { type: 'string' },
      error: { type: 'object' },
      message: { type: 'string' },
      continuation: { type: 'object' },
      continue_with: { type: 'object' },
    },
    required: ['status', 'id', 'alias', 'actionName', 'integrationName', 'inputKeys'],
  }
}

function codeModeExecuteOutputSchema() {
  return {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: [
          'executed',
          'error',
          'approval_required',
          'approval_pending',
          'approval_rejected',
          'approval_canceled',
          'approval_expired',
          'blocked',
          'cached',
          'unavailable',
          'tool_surface_changed',
          'execution_running',
        ],
      },
      output: {},
      logs: { type: 'array', items: { type: 'string' } },
      actionsExecuted: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            integration: { type: 'string' },
            integrationAlias: { type: 'string' },
            action: { type: 'string' },
            duration: { type: 'number' },
            success: { type: 'boolean' },
            error: { type: 'string' },
          },
          required: ['integration', 'action', 'duration', 'success'],
        },
      },
      durationMs: { type: 'number' },
      sandboxDurationMs: { type: 'number' },
      sandboxTimings: { type: 'object' },
      timings: { type: 'object' },
      sandbox: { type: 'object' },
      error: { type: 'string' },
      view: { type: 'string', enum: ['approval_required', 'links'] },
      title: { type: 'string' },
      description: { type: 'string' },
      links: { type: 'array', items: { type: 'object' } },
      data: {},
      approval: { type: 'object' },
      approvals: { type: 'array', items: { type: 'object' } },
      approvalGroup: { type: 'object' },
      approval_url: { type: 'string' },
      continue_with: { type: 'object' },
      continuation: { type: 'object' },
      message: { type: 'string' },
      errorType: { type: 'string' },
      reason: { type: 'string' },
      suggested_fix: { type: 'string' },
      noActionsExecuted: { type: 'boolean' },
    },
    required: [],
  }
}

/**
 * Handle a tools/call for a CODE mode MCP server.
 */
export async function handleCodeModeToolCall(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  toolName: string,
  args: Record<string, unknown>,
  timeoutMs?: number,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<ToolResult> {
  const serverTools = await db
    .select()
    .from(mcpServerTools)
    .where(eq(mcpServerTools.mcpServerId, mcpServer.id))
    .orderBy(mcpServerTools.sortOrder)

  switch (toolName) {
    case 'weavz_search':
      return handleSearch(db, mcpServer, serverTools, args)
    case 'weavz_read_api':
      return handleReadApi(db, mcpServer, args, serverTools)
    case 'weavz_action_info':
      return handleDirectActionMetadata(() => buildMcpDirectActionInfo(db, runtime, mcpServer, serverTools, args))
    case 'weavz_action_options':
      return handleDirectActionMetadata(() => resolveMcpDirectActionOptions(db, runtime, mcpServer, serverTools, args))
    case 'weavz_validate_action':
      return handleDirectActionMetadata(() => validateMcpDirectActionInput(db, runtime, mcpServer, serverTools, args))
    case 'weavz_call_action': {
      const tool = resolveDirectActionTool(serverTools, args)
      return executeMcpDirectAction(db, runtime, mcpServer, tool, {
        input: args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : {},
      }, {
        toolName,
        mcpMode: 'CODE',
        source: approvalOptions?.source,
        observability,
        mcpAuthMethod: approvalOptions?.mcpAuthMethod,
        outputEnvelope: true,
        idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : null,
      })
    }
    case 'weavz_execute':
      return handleExecuteTool(db, runtime, mcpServer, serverTools, args, timeoutMs, observability, approvalOptions)
    default:
      return {
        content: [{ type: 'text', text: `Unknown tool: ${toolName}` }],
        isError: true,
      }
  }
}

async function handleDirectActionMetadata(loader: () => Promise<Record<string, unknown>>): Promise<ToolResult> {
  try {
    const result = await loader()
    return {
      structuredContent: result,
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      structuredContent: {
        status: 'error',
        error: {
          code: error instanceof CodeModeProbeError ? `HTTP_${error.status}` : 'DIRECT_ACTION_ERROR',
          message,
        },
      },
      content: [{ type: 'text', text: `Error: ${message}` }],
      isError: true,
    }
  }
}

// ============================================================================
// SEARCH
// ============================================================================

async function handleSearch(
  db: Database,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  args: Record<string, unknown>
): Promise<{ structuredContent?: Record<string, unknown>; content: Array<{ type: string; text: string }> }> {
  const metadataMap = new Map<string, IntegrationMetadata>()
  for (const tool of serverTools) {
    if (!metadataMap.has(tool.integrationName)) {
      const meta = await getIntegrationMetadata(tool.integrationName)
      if (meta) metadataMap.set(tool.integrationName, meta)
    }
  }

  const query = normalizeSearchQuery(args)
  let filteredTools = serverTools
  if (query) {
    filteredTools = serverTools
      .map((tool, index) => ({
        tool,
        index,
        score: scoreToolSearchMatch(tool, metadataMap.get(tool.integrationName), query),
      }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(item => item.tool)
  }

  const hiddenInputs = await resolveHiddenInputKeysForTools(db, mcpServer, filteredTools)
  const summary = generateToolSummary(filteredTools, metadataMap, hiddenInputs)
  const structuredContent = buildSearchStructuredContent(filteredTools, metadataMap, hiddenInputs)

  return {
    structuredContent,
    content: [
      {
        type: 'text',
        text: filteredTools.length === 0
          ? 'No matching tools found.'
          : `Found ${filteredTools.length} tool(s):\n\n${summary}`,
      },
    ],
  }
}

const SEARCH_SYNONYMS: Record<string, string[]> = {
  fetch: ['web-reader', 'web', 'url', 'http', 'request', 'markdown'],
  scrape: ['web-reader', 'web', 'url', 'fetch', 'markdown'],
  browser: ['agent-browser', 'agent-browser-ai', 'agent-browser-stealth', 'agent-browser-stealth-ai', 'agent-local-browser-control', 'agent_browser', 'browser_ai', 'browser_stealth', 'stealth_browser', 'stealth_browser_ai', 'local_browser', 'web-reader', 'web', 'url', 'fetch', 'page', 'screenshot', 'navigate', 'snapshot', 'click', 'observe', 'extract'],
  page: ['agent-browser', 'agent-browser-ai', 'agent-browser-stealth', 'agent-browser-stealth-ai', 'agent-local-browser-control', 'web-reader', 'web', 'url', 'fetch', 'snapshot', 'observe'],
  screenshot: ['agent-browser', 'agent-browser-stealth', 'agent-browser-stealth-ai', 'agent-local-browser-control', 'browser', 'page'],
  navigate: ['agent-browser', 'agent-browser-stealth', 'agent-browser-stealth-ai', 'agent-local-browser-control', 'browser', 'page'],
  observe: ['agent-browser-ai', 'agent-browser-stealth-ai', 'browser_ai', 'stealth_browser_ai', 'browser', 'page'],
  extract: ['agent-browser-ai', 'agent-browser-stealth-ai', 'browser_ai', 'stealth_browser_ai', 'browser', 'page'],
  url: ['web-reader', 'web', 'fetch', 'http'],
  request: ['web-reader', 'web', 'fetch', 'http'],
  file: ['storage', 'files', 'download'],
  files: ['storage', 'file', 'download'],
  download: ['storage', 'files', 'get_download_url'],
  key: ['kv-store', 'kv', 'state', 'value'],
  value: ['kv-store', 'kv', 'state', 'key'],
  cache: ['kv-store', 'kv', 'state'],
  state: ['kv-store', 'kv', 'key', 'value'],
  message: ['slack', 'channel', 'chat', 'send_channel_message'],
  chat: ['slack', 'message', 'channel'],
  channel: ['slack', 'message', 'send_channel_message'],
  mail: ['gmail', 'email', 'send_email'],
  email: ['gmail', 'mail', 'send_email'],
  model: ['deepseek', 'openai', 'ask', 'summarize'],
  json: ['deepseek', 'openai', 'model', 'structured'],
  summarize: ['deepseek', 'openai', 'model', 'summary'],
  dashboard: ['weavz-dynamic-dashboard', 'chart', 'visualize', 'graph', 'report'],
  chart: ['weavz-dynamic-dashboard', 'dashboard', 'visualize', 'graph'],
  visualize: ['weavz-dynamic-dashboard', 'dashboard', 'chart', 'graph'],
  graph: ['weavz-dynamic-dashboard', 'dashboard', 'chart', 'visualize'],
  report: ['weavz-dynamic-dashboard', 'dashboard', 'summary'],
}

function normalizeSearchQuery(args: Record<string, unknown>): string | undefined {
  if (typeof args.query === 'string' && args.query.trim()) return args.query.trim()
  if (typeof args.code === 'string' && args.code.trim()) return args.code.trim()
  return undefined
}

function queryTokens(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^a-z0-9_-]+/).filter(Boolean))]
}

function expandedQueryTokens(query: string): string[] {
  const tokens = queryTokens(query)
  const expanded = new Set<string>()
  for (const token of tokens) {
    expanded.add(token)
    for (const synonym of SEARCH_SYNONYMS[token] || []) expanded.add(synonym)
  }
  return [...expanded]
}

function includesToken(value: string | undefined, token: string): boolean {
  return Boolean(value && value.toLowerCase().includes(token))
}

function scoreToolSearchMatch(tool: McpServerTool, metadata: IntegrationMetadata | undefined, query: string): number {
  const action = metadata?.actions[tool.actionName]
  const alias = tool.integrationAlias.toLowerCase()
  const namespace = codeSafeName(tool.integrationAlias).toLowerCase()
  const integrationName = tool.integrationName.toLowerCase()
  const actionName = tool.actionName.toLowerCase()
  let score = 0

  for (const token of expandedQueryTokens(query)) {
    if (token === alias || token === namespace) score += 120
    else if (token === integrationName) score += 100
    else if (token === actionName || token === codeSafeName(tool.actionName).toLowerCase()) score += 80
    else if (includesToken(alias, token) || includesToken(namespace, token)) score += 55
    else if (includesToken(integrationName, token) || includesToken(metadata?.displayName, token)) score += 45
    else if (includesToken(actionName, token) || includesToken(action?.displayName, token)) score += 35
    else if (includesToken(action?.description, token) || includesToken(tool.description || undefined, token)) score += 20
  }

  return score
}

function buildSearchStructuredContent(
  tools: McpServerTool[],
  metadataMap: Map<string, IntegrationMetadata>,
  hiddenInputsByTool: Map<string, Set<string>>,
): Record<string, unknown> {
  const byAlias = new Map<string, {
    alias: string
    namespace: string
    displayName: string
    sourceIntegrationName: string
    actions: Array<Record<string, unknown>>
  }>()

  for (const tool of tools) {
    const metadata = metadataMap.get(tool.integrationName)
    const action = metadata?.actions[tool.actionName]
    const fallbackHiddenInputs = new Set(Object.keys((tool.inputDefaults as Record<string, unknown>) || {}))
    const hiddenInputs = hiddenInputsByTool.get(toolInputVisibilityKey(tool)) || fallbackHiddenInputs
    const entry = byAlias.get(tool.integrationAlias) || {
      alias: tool.integrationAlias,
      namespace: `weavz.${codeSafeName(tool.integrationAlias)}`,
      displayName: metadata?.displayName || tool.integrationAlias,
      sourceIntegrationName: tool.integrationName,
      actions: [],
    }

    entry.actions.push({
      actionName: tool.actionName,
      functionName: codeSafeName(tool.actionName),
      description: action?.description || tool.description || '',
      hiddenKeys: Array.from(hiddenInputs).sort(),
      ...(safeDestinationStubForTool(tool, hiddenInputs) || {}),
    })
    byAlias.set(tool.integrationAlias, entry)
  }

  return {
    integrations: [...byAlias.values()],
  }
}

// ============================================================================
// READ API
// ============================================================================

function normalizeStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(Boolean)
}

function uniquePreservingOrder(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

async function handleReadApi(
  db: Database,
  mcpServer: McpServer,
  args: Record<string, unknown>,
  serverTools: McpServerTool[]
): Promise<ToolResult> {
  const requestedAliases = uniquePreservingOrder([
    ...normalizeStringList(args.alias),
    ...normalizeStringList(args.aliases),
  ])
  const requestedActions = uniquePreservingOrder([
    ...normalizeStringList(args.action),
    ...normalizeStringList(args.actions),
  ])
  const actionFilter = requestedActions.length > 0 ? new Set(requestedActions) : undefined
  const detail: DeclarationDetail = args.detail === 'signatures' ? 'signatures' : 'full'

  if (requestedAliases.length === 0) {
    return {
      content: [{ type: 'text', text: 'Missing required parameter: alias or aliases' }],
      isError: true,
    }
  }
  assertNoCodeNamespaceCollisions(serverTools)

  const aliasFilter = new Set(requestedAliases)
  const selectedTools = serverTools.filter(tool => aliasFilter.has(tool.integrationAlias)
    && (!actionFilter || actionFilter.has(tool.actionName)))
  const hiddenInputs = await resolveHiddenInputKeysForTools(db, mcpServer, selectedTools)
  const declarations: string[] = []
  const structuredDeclarations: Array<{
    alias: string
    namespace: string
    sourceIntegrationName: string
    code: string
  }> = []
  const errors: string[] = []

  for (const alias of requestedAliases) {
    const aliasMatch = serverTools.find((t) => t.integrationAlias === alias)
    if (!aliasMatch) {
      errors.push(`Alias not found on this MCP server: ${alias}. Call weavz_search first and use an alias from the results.`)
      continue
    }

    const integrationName = aliasMatch.integrationName
    const metadata = await getIntegrationMetadata(integrationName)
    if (!metadata) {
      errors.push(`App metadata not found for alias ${alias} (${integrationName})`)
      continue
    }

    const targetDeclarations = [alias]
      .map((targetAlias) => ({
        alias: targetAlias,
        namespace: `weavz.${codeSafeName(targetAlias)}`,
        sourceIntegrationName: integrationName,
        code: generateIntegrationDeclarations(targetAlias, metadata, serverTools, hiddenInputs, actionFilter, {
          includeHelpers: false,
          detail,
        }),
      }))
      .filter((item): item is {
        alias: string
        namespace: string
        sourceIntegrationName: string
        code: string
      } => Boolean(item.code))

    if (targetDeclarations.length === 0) {
      const actionList = requestedActions.map(action => `\`${action}\``).join(', ')
      errors.push(`No matching action${requestedActions.length === 1 ? '' : 's'} for alias ${alias}${actionList ? `: ${actionList}` : ''}`)
      continue
    }

    declarations.push(...targetDeclarations.map(item => item.code))
    structuredDeclarations.push(...targetDeclarations)
  }

  if (declarations.length === 0) {
    return {
      content: [{ type: 'text', text: errors.join('\n') || 'No matching declarations found.' }],
      isError: true,
    }
  }

  const warnings = errors.length > 0 ? `// Warnings:\n${errors.map(error => `// - ${error}`).join('\n')}\n\n` : ''
  const helpers = generateCodeModeHelpersDeclaration()

  return {
    structuredContent: {
      detail,
      aliases: uniquePreservingOrder(structuredDeclarations.map(item => item.alias)),
      actions: requestedActions,
      warnings: errors,
      declarations: structuredDeclarations,
    },
    content: [{ type: 'text', text: `${warnings}${helpers}${declarations.join('\n')}` }],
  }
}

// ============================================================================
// EXECUTE
// ============================================================================

async function handleExecuteTool(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  args: Record<string, unknown>,
  timeoutMs?: number,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<ToolResult> {
  const hasCode = typeof args.code === 'string' && args.code.trim().length > 0
  const hasApprovalId = typeof args.approvalId === 'string' && args.approvalId.trim().length > 0

  if (hasCode && hasApprovalId) {
    return markExecutionStatus({
      content: [{
        type: 'text',
        text: 'Pass either code to start a Code Mode run or approvalId to fetch an approved run result. Do not pass both.',
      }],
      isError: true,
    }, 'not_executed')
  }

  if (hasApprovalId) {
    const waitOverride = parseCodeModeApprovalWaitOverride(args.waitForApprovalSeconds)
    if (!waitOverride.ok) {
      return markExecutionStatus({
        content: [{ type: 'text', text: waitOverride.error }],
        isError: true,
      }, 'not_executed')
    }
    return handleApprovalResult(
      db,
      runtime,
      mcpServer,
      serverTools,
      args.approvalId as string,
      timeoutMs,
      observability,
      approvalOptions,
      waitOverride.value,
    )
  }

  return handleExecute(db, runtime, mcpServer, serverTools, args.code as string, timeoutMs, observability, approvalOptions)
}

function classifyCodeModeExecutionIssue(result: SandboxResult): {
  errorType: 'syntax_error'
  reason: string
  suggested_fix: string
  noActionsExecuted: boolean
} | null {
  if (result.success || !result.error || result.actionsExecuted.length > 0) return null
  const error = result.error
  const isSyntaxError = /\bSyntaxError\b/i.test(error)
    || /Unexpected token/i.test(error)
    || /Unexpected end of input/i.test(error)
    || /Invalid or unexpected token/i.test(error)
    || /Unterminated/i.test(error)
    || /missing \)/i.test(error)
  if (!isSyntaxError) return null

  return {
    errorType: 'syntax_error',
    reason: 'The JavaScript snippet failed to parse before any Weavz action ran.',
    suggested_fix: 'Fix the JavaScript syntax and retry the same workflow. When building markdown, prompts, or reports, prefer arrays plus `.join("\\n")`, helper functions, and JSON.stringify over nested or escaped backtick template strings.',
    noActionsExecuted: true,
  }
}

function buildExecuteStructuredContent(result: SandboxResult): Record<string, unknown> {
  const issue = classifyCodeModeExecutionIssue(result)
  const browserActionMs = result.actionsExecuted
    .filter(action => action.integration === 'agent-browser' || action.integration === 'agent-browser-ai' || action.integration === 'agent-browser-stealth' || action.integration === 'agent-browser-stealth-ai' || action.integration === 'agent-local-browser-control')
    .reduce((total, action) => total + (Number.isFinite(action.duration) ? action.duration : 0), 0)
  const timings = {
    totalExecuteMs: result.duration,
    sandboxMs: result.sandboxDurationMs ?? result.duration,
    browserActionMs,
    ...(result.sandboxTimings?.leaseAcquireMs !== undefined ? { sandboxLeaseAcquireMs: result.sandboxTimings.leaseAcquireMs } : {}),
    ...(result.sandboxTimings?.sandboxWorkerHttpMs !== undefined ? { sandboxWorkerHttpMs: result.sandboxTimings.sandboxWorkerHttpMs } : {}),
    ...(result.sandboxTimings?.totalMs !== undefined ? { sandboxWorkerTotalMs: result.sandboxTimings.totalMs } : {}),
    ...(result.sandboxTimings?.execMs !== undefined ? { sandboxWorkerExecMs: result.sandboxTimings.execMs } : {}),
    steps: result.actionsExecuted.map(action => ({
      name: `${action.integrationAlias || action.integration}/${action.action}`,
      integration: action.integration,
      ...(action.integrationAlias ? { integrationAlias: action.integrationAlias } : {}),
      action: action.action,
      ms: action.duration,
      success: action.success,
      ...(action.error ? { error: action.error } : {}),
    })),
  }
  return {
    status: result.success ? 'executed' : 'error',
    output: result.output,
    logs: result.logs,
    actionsExecuted: result.actionsExecuted,
    durationMs: result.duration,
    sandboxDurationMs: result.sandboxDurationMs ?? result.duration,
    ...(result.sandboxTimings ? { sandboxTimings: result.sandboxTimings } : {}),
    timings,
    ...(result.sandboxPool ? { sandbox: result.sandboxPool } : {}),
    ...(result.error ? { error: result.error } : {}),
    ...(issue || {}),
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

async function handleExecute(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  code: string,
  timeoutMs?: number,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<ToolResult> {
  if (!code) {
    return markExecutionStatus({
      content: [{ type: 'text', text: 'Missing required parameter: code' }],
      isError: true,
    }, 'not_executed')
  }
  assertNoCodeNamespaceCollisions(serverTools)
  const codeRunApprovalInput = approvalOptions?.codeRunApprovalInput
    || await buildCodeRunApprovalInput(mcpServer, serverTools, code)

  const codeApproval = await evaluateMcpCodeExecutionApproval(db, runtime, mcpServer, code, {
    source: approvalOptions?.source,
    observability,
    mcpAuthMethod: approvalOptions?.mcpAuthMethod,
    approvedPolicyIds: approvalOptions?.approvedPolicyIds,
    approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
    approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
    codeRunCode: approvalOptions?.codeRunCode || code,
    codeRunApprovalInput,
  })
  if (codeApproval) {
    const payload = parseApprovalRequiredToolResult(codeApproval)
    if (payload) {
      await storeCodeApprovalContinuation(runtime, payload, buildCodeApprovalContinuation(mcpServer, code, codeRunApprovalInput, timeoutMs, approvalOptions))
      return markExecutionStatus(withApprovalContinuationHint(mcpServer, codeApproval, payload), 'not_executed')
    }
    return markExecutionStatus(codeApproval, 'not_executed')
  }

  const predictedActionApproval = await evaluatePredictedCodeRunApproval(
    db,
    runtime,
    mcpServer,
    serverTools,
    codeRunApprovalInput,
    observability,
    approvalOptions,
  )
  if (predictedActionApproval) {
    const payload = parseApprovalRequiredToolResult(predictedActionApproval)
    if (payload) {
      await storeCodeApprovalContinuation(runtime, payload, buildCodeApprovalContinuation(mcpServer, code, codeRunApprovalInput, timeoutMs, approvalOptions))
      return markExecutionStatus(withApprovalContinuationHint(mcpServer, predictedActionApproval, payload), 'not_executed')
    }
    return markExecutionStatus(predictedActionApproval, 'not_executed')
  }

  const result = await executeCode(db, runtime, mcpServer, serverTools, code, timeoutMs, observability, {
    ...approvalOptions,
    codeRunCode: approvalOptions?.codeRunCode || code,
    codeRunApprovalInput,
  })
  const approvalRequired = approvalRequiredFromSandboxResult(result)
  if (approvalRequired) {
    const payload = parseApprovalRequiredToolResult(approvalRequired)
    if (payload) {
      await storeCodeApprovalContinuation(runtime, payload, buildCodeApprovalContinuation(mcpServer, code, codeRunApprovalInput, timeoutMs, approvalOptions))
      return markSandboxRunDetails(markExecutionStatus(withApprovalContinuationHint(mcpServer, approvalRequired, payload), 'not_executed'), result)
    }
    return markSandboxRunDetails(markExecutionStatus(approvalRequired, 'not_executed'), result)
  }

  const parts: string[] = []
  const linkPresentation = buildLinkPresentationFromOutput(result.output)
  const dynamicDashboard = isDynamicDashboardEnvelope(result.output) ? result.output : null
  const screenshot = screenshotEnvelope(result.output)

  if (dynamicDashboard) {
    parts.push(formatDashboardText(dynamicDashboard))
  } else if (screenshot) {
    parts.push(`## Result\n\`\`\`json\n${JSON.stringify(screenshot.metadata, null, 2)}\n\`\`\``)
  } else if (linkPresentation) {
    parts.push(formatLinksText(linkPresentation))
  } else if (result.output !== undefined) {
    parts.push(`## Result\n\`\`\`json\n${JSON.stringify(result.output, null, 2)}\n\`\`\``)
  }

  if (result.logs.length > 0) {
    parts.push(`## Console Output\n\`\`\`\n${result.logs.join('\n')}\n\`\`\``)
  }

  if (result.actionsExecuted.length > 0) {
    const trace = result.actionsExecuted
      .map(
        (a) =>
          `- ${a.integration}/${a.action}: ${a.success ? 'OK' : 'FAILED'}${a.error ? ` (${a.error})` : ''} [${a.duration}ms]`
      )
      .join('\n')
    parts.push(`## Actions Executed\n${trace}`)
  }

  const executionIssue = classifyCodeModeExecutionIssue(result)
  if (result.error) {
    parts.push(`## Error\n${result.error}`)
    if (executionIssue) {
      parts.push(`## What happened\n${executionIssue.reason}`)
      parts.push(`## Suggested fix\n${executionIssue.suggested_fix}`)
    }
  }

  const durationText = typeof result.sandboxDurationMs === 'number'
    ? `\n_Duration: ${result.duration}ms (sandbox: ${result.sandboxDurationMs}ms)_`
    : `\n_Duration: ${result.duration}ms_`
  parts.push(durationText)
  const executionStructuredContent = buildExecuteStructuredContent(result)
  const structuredContent = dynamicDashboard
    ? { ...dynamicDashboard, view: DYNAMIC_DASHBOARD_VIEW }
    : screenshot
      ? { ...executionStructuredContent, output: screenshot.metadata }
      : linkPresentation || executionStructuredContent
  const content: ToolResult['content'] = screenshot
    ? [
        { type: 'image', data: screenshot.imageContent, mimeType: screenshot.mimeType },
        { type: 'text', text: parts.join('\n\n') },
      ]
    : [{ type: 'text', text: parts.join('\n\n') }]

  return markSandboxRunDetails(markExecutionStatus({
    content,
    structuredContent,
    isError: !result.success,
    _meta: dynamicDashboard ? dynamicDashboardPresentationMeta() : undefined,
  }, 'executed'), result)
}

async function evaluatePredictedCodeRunApproval(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  codeRunApprovalInput: CodeRunApprovalInput,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<ToolResult | null> {
  const plannedApprovalMatches = await collectPredictedApprovalMatches(
    db,
    mcpServer,
    serverTools,
    codeRunApprovalInput,
    approvalOptions,
  )
  const plannedCodeRunApprovalInput = plannedApprovalMatches.approvalRequiredTools.length > 0
    ? {
        ...codeRunApprovalInput,
        approvalRequiredTools: plannedApprovalMatches.approvalRequiredTools,
        approvalGroups: plannedApprovalMatches.approvalGroups,
        impactSummary: [
          ...codeRunApprovalInput.impactSummary,
          `Approval policies match ${plannedApprovalMatches.approvalRequiredTools.length} predicted action${plannedApprovalMatches.approvalRequiredTools.length === 1 ? '' : 's'} across ${plannedApprovalMatches.approvalGroups.length} approval decision${plannedApprovalMatches.approvalGroups.length === 1 ? '' : 's'}.`,
        ],
      }
    : codeRunApprovalInput

  if (plannedApprovalMatches.blockedTool) {
    const tool = serverTools.find(candidate =>
      candidate.integrationAlias === plannedApprovalMatches.blockedTool?.integrationAlias
      && candidate.actionName === plannedApprovalMatches.blockedTool?.actionName
    )
    if (!tool) return null
    return evaluateMcpActionApproval(db, runtime, mcpServer, tool, {
      input: {},
      partialIds: [],
      enforcedKeys: [],
    }, {
      source: approvalOptions?.source,
      observability,
      mcpAuthMethod: approvalOptions?.mcpAuthMethod,
      mcpMode: 'CODE',
      approvedPolicyIds: approvalOptions?.approvedPolicyIds,
      approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
      approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
      codeRunCode: approvalOptions?.codeRunCode || codeRunApprovalInput.code,
      codeRunApprovalInput: plannedCodeRunApprovalInput,
    })
  }

  if (plannedApprovalMatches.approvalGroups.length === 0) return null

  const approvalPayloads: ApprovalRequiredPayload[] = []
  const requestedPolicyIds = new Set<string>()
  const approvedActionGrants = approvalOptions?.approvedCodeRunActionGrants || []
  for (const group of plannedApprovalMatches.approvalGroups) {
    if (requestedPolicyIds.has(group.approvalPolicyId)) continue
    if (approvalGroupCoveredByGrants(group, approvedActionGrants)) continue
    const predictedTool = group.tools[0]
    const tool = serverTools.find(candidate =>
      candidate.integrationAlias === predictedTool.integrationAlias
      && candidate.actionName === predictedTool.actionName
    )
    if (!tool) continue

    const result = await evaluateMcpActionApproval(db, runtime, mcpServer, tool, {
      input: {},
      partialIds: [],
      enforcedKeys: [],
    }, {
      source: approvalOptions?.source,
      observability,
      mcpAuthMethod: approvalOptions?.mcpAuthMethod,
      mcpMode: 'CODE',
      approvedPolicyIds: approvalOptions?.approvedPolicyIds,
      approvedCodeRunActionGrants: approvedActionGrants,
      approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
      codeRunCode: approvalOptions?.codeRunCode || codeRunApprovalInput.code,
      codeRunApprovalInput: plannedCodeRunApprovalInput,
    })
    const payload = result ? parseApprovalRequiredToolResult(result) : null
    if (payload) {
      payload.approval.policyId ||= group.approvalPolicyId
      payload.approval.policyName ||= group.approvalPolicyName
      approvalPayloads.push(payload)
      requestedPolicyIds.add(group.approvalPolicyId)
    } else if (result) {
      return result
    }
  }

  if (approvalPayloads.length === 0) return null
  return buildCodeApprovalRequiredResult(approvalPayloads)
}

async function collectPredictedApprovalMatches(
  db: Database,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  codeRunApprovalInput: CodeRunApprovalInput,
  approvalOptions?: CodeApprovalOptions,
): Promise<{
  approvalRequiredTools: NonNullable<CodeRunApprovalInput['approvalRequiredTools']>
  approvalGroups: PredictedApprovalGroup[]
  blockedTool: CodeRunApprovalInput['predictedTools'][number] | null
}> {
  const approvalRequiredTools: NonNullable<CodeRunApprovalInput['approvalRequiredTools']> = []
  const approvalGroups = new Map<string, PredictedApprovalGroup>()
  let blockedTool: CodeRunApprovalInput['predictedTools'][number] | null = null

  for (const predictedTool of codeRunApprovalInput.predictedTools || []) {
    const tool = serverTools.find(candidate =>
      candidate.integrationAlias === predictedTool.integrationAlias
      && candidate.actionName === predictedTool.actionName
    )
    if (!tool) continue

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

    const source = approvalOptions?.source === 'playground' ? 'playground' as const : 'mcp_code' as const
    const approvalContext = {
      orgId: mcpServer.orgId,
      workspaceId: mcpServer.workspaceId || null,
      endUserId: mcpServer.endUserId || null,
      source,
      mcpServerId: mcpServer.id,
      mcpMode: 'CODE' as const,
      mcpAuthMode: mcpServer.authMode,
      workspaceIntegrationId: tool.sourceWorkspaceIntegrationId || null,
      integrationName: tool.integrationName,
      integrationAlias: tool.integrationAlias || null,
      actionName: tool.actionName,
      connectionStrategy: workspaceIntegration?.connectionStrategy || null,
      connectionScopeSummary: workspaceIntegration?.connectionStrategy || null,
      partialIds: [],
      enforcedKeys: [],
      input: {},
      requestedByType: source === 'playground' ? 'dashboard' : `mcp_${approvalOptions?.mcpAuthMethod || 'bearer'}`,
      requestedById: mcpServer.endUserId || mcpServer.id,
    }
    const candidatePolicies = await loadCandidateApprovalPolicies(db, approvalContext)
    const approvalEvaluation = evaluateApprovalPolicies(candidatePolicies, approvalContext)
    if (approvalEvaluation.decision === 'block') {
      blockedTool = {
        ...predictedTool,
        approvalPolicyId: approvalEvaluation.matchedPolicy?.id,
        approvalPolicyName: approvalEvaluation.matchedPolicy?.name,
        approvalAccessMode: approvalEvaluation.matchedPolicy?.approvalAccessMode
          ? normalizeApprovalAccessMode(approvalEvaluation.matchedPolicy.approvalAccessMode)
          : undefined,
      }
      break
    }
    if (approvalEvaluation.decision === 'require_approval' && approvalEvaluation.matchedPolicy) {
      const approvalAccessMode = normalizeApprovalAccessMode(approvalEvaluation.matchedPolicy.approvalAccessMode)
      const plannedTool = {
        ...predictedTool,
        approvalPolicyId: approvalEvaluation.matchedPolicy.id,
        approvalPolicyName: approvalEvaluation.matchedPolicy.name,
        approvalAccessMode,
      }
      approvalRequiredTools.push(plannedTool)
      const existing = approvalGroups.get(approvalEvaluation.matchedPolicy.id)
      if (existing) existing.tools.push(plannedTool)
      else {
        approvalGroups.set(approvalEvaluation.matchedPolicy.id, {
          approvalPolicyId: approvalEvaluation.matchedPolicy.id,
          approvalPolicyName: approvalEvaluation.matchedPolicy.name,
          approvalAccessMode,
          tools: [plannedTool],
        })
      }
    }
  }

  return { approvalRequiredTools, approvalGroups: [...approvalGroups.values()], blockedTool }
}

function buildCodeApprovalRequiredResult(payloads: ApprovalRequiredPayload[]): ToolResult {
  const approvals = payloads.flatMap(approvalPayloadsFromPayload)
  const primary = approvals.find(approval => approval.hostedApprovalUrl)
    || approvals.find(approval => approval.dashboardUrl)
    || approvals[0]
  const syntheticRequests = approvals.map(approval => ({
    id: approval.id,
    status: 'pending',
  } as typeof approvalRequests.$inferSelect))
  const approvalGroup = buildApprovalGroupSummary(approvals, syntheticRequests)
  const payload: ApprovalRequiredPayload = {
    status: 'approval_required',
    approval: primary,
    approvals,
    approvalGroup,
    message: [
      `This Code Mode run needs ${approvals.length} approval decision${approvals.length === 1 ? '' : 's'} before Weavz can finish it.`,
      primary.hostedApprovalUrl
        ? 'Open the approval URL first; remaining dashboard-only approvals are listed in approvals.'
        : 'Open the dashboard approval URL first.',
      `After each approval, call weavz_execute with { "approvalId": "${primary.id}" } to continue.`,
    ].join(' '),
  }
  const presentation = buildApprovalRequiredPresentation(payload)
  return {
    structuredContent: presentation,
    content: [{ type: 'text', text: formatApprovalRequiredText(presentation) }],
    isError: false,
  }
}

async function handleApprovalResult(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  approvalId: string,
  timeoutMs?: number,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
  waitForApprovalSeconds?: number,
): Promise<ToolResult> {
  if (!approvalId || !approvalId.startsWith('apr_')) {
    return markExecutionStatus({
      content: [{ type: 'text', text: 'Missing or invalid approvalId. Use the apr_ id returned by weavz_execute.' }],
      isError: true,
    }, 'not_executed')
  }

  const continuationRaw = await runtime.cache.get(`${APPROVAL_CONTINUATION_PREFIX}${approvalId}`)
  if (!continuationRaw) {
    return markExecutionStatus({
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: 'unavailable',
          approvalId,
          message: 'The approved Code Mode continuation is no longer available. Start a new run if you still need this result.',
        }, null, 2),
      }],
      isError: false,
    }, 'not_executed')
  }

  let continuation: CodeApprovalContinuation
  try {
    continuation = JSON.parse(continuationRaw) as CodeApprovalContinuation
  } catch {
    return markExecutionStatus({
      content: [{ type: 'text', text: 'Stored approval continuation is invalid. Start a new run.' }],
      isError: true,
    }, 'not_executed')
  }

  const [approval] = await db.select()
    .from(approvalRequests)
    .where(and(
      eq(approvalRequests.id, approvalId),
      eq(approvalRequests.orgId, mcpServer.orgId),
      eq(approvalRequests.mcpServerId, mcpServer.id),
    ))
    .limit(1)

  if (!approval) {
    return markExecutionStatus({
      content: [{ type: 'text', text: `Approval request not found: ${approvalId}` }],
      isError: true,
    }, 'not_executed')
  }

  if (continuation.kind !== 'mcp_code' || continuation.orgId !== mcpServer.orgId || continuation.mcpServerId !== mcpServer.id) {
    return markExecutionStatus({
      content: [{ type: 'text', text: 'Approval continuation does not belong to this MCP server.' }],
      isError: true,
    }, 'not_executed')
  }

  const currentCodeHash = await createCodeHash(continuation.code)
  if (continuation.codeHash && continuation.codeHash !== currentCodeHash) {
    return markExecutionStatus({
      content: [{ type: 'text', text: 'Approval continuation code integrity check failed. Start a new run.' }],
      isError: true,
    }, 'not_executed')
  }

  const currentToolSurfaceHash = await createToolSurfaceHash(serverTools)
  if (continuation.toolSurfaceHash && continuation.toolSurfaceHash !== currentToolSurfaceHash) {
    return markExecutionStatus({
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: 'tool_surface_changed',
          approval: { id: approval.id },
          message: 'This MCP server changed after the approval was requested. Start a new Code Mode run so the reviewer sees the current tools.',
        }, null, 2),
      }],
      isError: true,
    }, 'not_executed')
  }
  const continuationApprovalInput = continuation.codeRunApprovalInput
    || await buildCodeRunApprovalInput(mcpServer, serverTools, continuation.code)
  const storedApprovals = continuation.approvals?.length
    ? continuation.approvals
    : continuation.approval
      ? [continuation.approval]
      : []
  const approvalIds = uniqueStrings([approval.id, ...(continuation.approvalIds || []), ...storedApprovals.map(item => item.id)])
  const groupApprovals = approvalIds.length > 1
    ? await db.select()
      .from(approvalRequests)
      .where(and(
        eq(approvalRequests.orgId, mcpServer.orgId),
        eq(approvalRequests.mcpServerId, mcpServer.id),
        inArray(approvalRequests.id, approvalIds),
      ))
    : [approval]
  const requestsById = new Map(groupApprovals.map(request => [request.id, request]))
  const approvalPayloads = approvalIds.map((id) => {
    const stored = storedApprovals.find(item => item.id === id)
    const request = requestsById.get(id)
    return stored || (request
      ? {
          id: request.id,
          ...(request.policyId ? { policyId: request.policyId } : {}),
          approvalAccessMode: request.approvalAccessMode,
          approvalUrl: request.approvalUrl,
          ...(request.approvalUrl ? { dashboardUrl: request.approvalUrl } : {}),
          expiresAt: request.expiresAt.toISOString(),
        }
      : null)
  }).filter((item): item is ApprovalRequiredPayload['approval'] => !!item)
  const approvalGroup = buildApprovalGroupSummary(approvalPayloads, groupApprovals)
  const approvedRequests = groupApprovals.filter(item => item.status === 'approved')
  const approvedCodeRunActionGrants = uniqueActionGrants([
    ...(continuation.approvedCodeRunActionGrants || []),
    ...approvedRequests.flatMap(actionGrantsFromApprovalRequest),
  ])
  const pendingApproval = approvalPayloads.find(item => approvalGroup.pendingApprovalIds.includes(item.id))
  const rejectedApproval = groupApprovals.find(item =>
    item.status === 'rejected' || item.status === 'canceled' || item.status === 'expired'
  )

  if (pendingApproval) {
    const waitSeconds = resolveCodeModeApprovalWaitSeconds(mcpServer.settings, waitForApprovalSeconds)
    if (waitSeconds > 0) {
      const statusChanged = await waitForApprovalStatusChange(db, runtime, mcpServer, approvalIds, groupApprovals, waitSeconds)
      if (statusChanged) {
        return handleApprovalResult(db, runtime, mcpServer, serverTools, approvalId, timeoutMs, observability, approvalOptions, 0)
      }
    }

    return markExecutionStatus({
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: 'approval_pending',
          approval: {
            ...pendingApproval,
          },
          approvals: approvalPayloads,
          approvalGroup,
          continuation: {
            tool: 'weavz_execute',
            arguments: { approvalId: pendingApproval.id },
          },
          message: approvalGroup.pending > 1
            ? `The Code Mode run is still waiting for ${approvalGroup.pending} approvals. Do not ask the user to type done; call weavz_execute again with only an approvalId from this group if you are still within your polling attempts.`
            : 'The Code Mode run is still waiting for approval. Do not ask the user to type done; call weavz_execute again with only the approvalId if you are still within your polling attempts.',
        }, null, 2),
      }],
      isError: false,
    }, 'not_executed')
  }

  if (rejectedApproval || approval.status !== 'approved') {
    const terminalApproval = rejectedApproval || approval
    return markExecutionStatus({
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: `approval_${terminalApproval.status}`,
          approval: { id: terminalApproval.id },
          approvals: approvalPayloads,
          approvalGroup,
          message: `The Code Mode run cannot continue because an approval is ${terminalApproval.status}.`,
        }, null, 2),
      }],
      isError: terminalApproval.status === 'rejected' || terminalApproval.status === 'canceled' || terminalApproval.status === 'expired',
    }, 'not_executed')
  }

  const cachedResult = await runtime.cache.get(`${APPROVAL_RESULT_PREFIX}${approvalId}`)
  if (cachedResult) {
    return markExecutionStatus(JSON.parse(cachedResult) as ToolResult, 'cached')
  }

  const lockKey = `${APPROVAL_RESULT_LOCK_PREFIX}${approvalId}`
  const lockAcquired = await runtime.cache.setNx(lockKey, '1', 120)
  if (!lockAcquired) {
    return markExecutionStatus({
      content: [{
        type: 'text',
        text: JSON.stringify({
          status: 'execution_running',
          approval: { id: approval.id },
          message: 'The approved Code Mode run is already being executed. Call weavz_execute again with only the approvalId in a few seconds.',
        }, null, 2),
      }],
      isError: false,
    }, 'not_executed')
  }

  try {
    const result = await handleExecute(
      db,
      runtime,
      mcpServer,
      serverTools,
      continuation.code,
      timeoutMs || continuation.timeoutMs,
      observability,
      {
        source: continuation.source || approvalOptions?.source,
        mcpAuthMethod: continuation.mcpAuthMethod || approvalOptions?.mcpAuthMethod,
        approvedCodeRunApprovalId: approval.id,
        codeRunCode: continuation.code,
        codeRunApprovalInput: continuationApprovalInput,
        approvedPolicyIds: uniqueStrings([
          ...(continuation.approvedPolicyIds || []),
          ...approvedRequests.map(item => item.policyId),
        ]),
        approvedCodeRunActionGrants,
      },
    )
    const ttl = ttlSecondsUntil(approval.expiresAt)
    await Promise.all(approvalIds.map(id => runtime.cache.set(`${APPROVAL_RESULT_PREFIX}${id}`, JSON.stringify(result), ttl)))
    return result
  } finally {
    await runtime.cache.delete(lockKey).catch(() => {})
  }
}

function approvalStatusFingerprint(
  approvalIds: string[],
  requests: Array<typeof approvalRequests.$inferSelect>,
): string {
  const byId = new Map(requests.map(request => [request.id, request.status]))
  return approvalIds.map(id => `${id}:${byId.get(id) || 'missing'}`).join('|')
}

function approvalStatusById(
  requests: Array<typeof approvalRequests.$inferSelect>,
): Map<string, string> {
  return new Map(requests.map(request => [request.id, request.status]))
}

function approvalWaitDbPollIntervalMs(startedAt: number): number {
  return Date.now() - startedAt < APPROVAL_WAIT_FAST_DB_POLL_WINDOW_MS
    ? APPROVAL_WAIT_FAST_DB_POLL_INTERVAL_MS
    : APPROVAL_WAIT_SLOW_DB_POLL_INTERVAL_MS
}

async function loadApprovalRequestsForIds(
  db: Database,
  mcpServer: McpServer,
  approvalIds: string[],
): Promise<Array<typeof approvalRequests.$inferSelect>> {
  if (approvalIds.length > 1) {
    return db.select()
      .from(approvalRequests)
      .where(and(
        eq(approvalRequests.orgId, mcpServer.orgId),
        eq(approvalRequests.mcpServerId, mcpServer.id),
        inArray(approvalRequests.id, approvalIds),
      ))
  }

  return db.select()
    .from(approvalRequests)
    .where(and(
      eq(approvalRequests.id, approvalIds[0]),
      eq(approvalRequests.orgId, mcpServer.orgId),
      eq(approvalRequests.mcpServerId, mcpServer.id),
    ))
    .limit(1)
}

async function waitForApprovalStatusChange(
  db: Database,
  runtime: Runtime,
  mcpServer: McpServer,
  approvalIds: string[],
  currentRequests: Array<typeof approvalRequests.$inferSelect>,
  waitSeconds: number,
): Promise<boolean> {
  const initialStatus = approvalStatusFingerprint(approvalIds, currentRequests)
  const initialStatusById = approvalStatusById(currentRequests)
  const startedAt = Date.now()
  const deadline = Date.now() + waitSeconds * 1000
  let nextDbPollAt = startedAt
  let forceDbPoll = false

  while (Date.now() < deadline) {
    const signal = await readApprovalStatusChangeSignal(runtime, approvalIds, 0)
    if (signal && signal.status !== initialStatusById.get(signal.approvalId)) {
      forceDbPoll = true
    }

    const now = Date.now()
    if (forceDbPoll || now >= nextDbPollAt) {
      const latest = await loadApprovalRequestsForIds(db, mcpServer, approvalIds)
      if (approvalStatusFingerprint(approvalIds, latest) !== initialStatus) {
        return true
      }
      forceDbPoll = false
      nextDbPollAt = Date.now() + approvalWaitDbPollIntervalMs(startedAt)
    }

    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) break
    const untilNextDbPollMs = Math.max(0, nextDbPollAt - Date.now())
    await new Promise(resolve => setTimeout(resolve, Math.min(
      APPROVAL_WAIT_SIGNAL_POLL_INTERVAL_MS,
      untilNextDbPollMs || APPROVAL_WAIT_SIGNAL_POLL_INTERVAL_MS,
      remainingMs,
    )))
  }

  const latest = await loadApprovalRequestsForIds(db, mcpServer, approvalIds)
  return approvalStatusFingerprint(approvalIds, latest) !== initialStatus
}

function approvalRequiredFromSandboxResult(result: SandboxResult): ToolResult | null {
  if (result.success || !result.error) return null
  const parsed = parseApprovalRequiredPayload(result.error)
  if (!parsed) return null
  const presentation = buildApprovalRequiredPresentation(parsed)
  return {
    structuredContent: presentation,
    content: [{ type: 'text', text: formatApprovalRequiredText(presentation) }],
    isError: false,
  }
}

function parseApprovalRequiredToolResult(result: ToolResult): ApprovalRequiredPayload | null {
  const structured = parseApprovalRequiredPayloadFromValue(result.structuredContent)
  if (structured) return structured
  const text = result.content[0]?.text
  if (!text) return null
  return parseApprovalRequiredPayload(text)
}

function parseApprovalRequiredPayloadFromValue(value: unknown): ApprovalRequiredPayload | null {
  if (
    value
    && typeof value === 'object'
    && (value as { status?: unknown }).status === 'approval_required'
    && typeof (value as { approval?: { id?: unknown } }).approval?.id === 'string'
  ) {
    return value as ApprovalRequiredPayload
  }
  return null
}

function parseApprovalRequiredPayload(message: string): ApprovalRequiredPayload | null {
  const candidates = [message]
  const start = message.indexOf('{')
  const end = message.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(message.slice(start, end + 1))

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (
        parsed
        && typeof parsed === 'object'
        && (parsed as { status?: unknown }).status === 'approval_required'
        && typeof (parsed as { approval?: { id?: unknown } }).approval?.id === 'string'
      ) {
        return parsed as ApprovalRequiredPayload
      }
    } catch {
      // Continue trying more specific substrings.
    }
  }

  return null
}

function ttlSecondsUntil(expiresAt: string | Date): number {
  const expiry = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt
  const seconds = Math.ceil((expiry.getTime() - Date.now()) / 1000)
  return Math.max(60, Math.min(seconds, 86_400))
}

async function storeCodeApprovalContinuation(
  runtime: Runtime,
  payload: ApprovalRequiredPayload,
  continuation: CodeApprovalContinuation,
): Promise<void> {
  const approvals = approvalPayloadsFromPayload(payload)
  const approvalIds = uniqueStrings(approvals.map(approval => approval.id))
  const stored = JSON.stringify({
    ...continuation,
    approval: payload.approval,
    approvals,
    approvalIds,
  })
  await Promise.all(approvals.map(approval =>
    runtime.cache.set(
      `${APPROVAL_CONTINUATION_PREFIX}${approval.id}`,
      stored,
      ttlSecondsUntil(approval.expiresAt),
    )
  ))
}

function buildCodeApprovalContinuation(
  mcpServer: McpServer,
  code: string,
  codeRunApprovalInput: CodeRunApprovalInput,
  timeoutMs?: number,
  approvalOptions?: CodeApprovalOptions,
): CodeApprovalContinuation {
  return {
    version: 1,
    kind: 'mcp_code',
    orgId: mcpServer.orgId,
    mcpServerId: mcpServer.id,
    code,
    codeHash: codeRunApprovalInput.codeHash,
    toolSurfaceHash: codeRunApprovalInput.toolSurfaceHash,
    codeRunApprovalInput,
    timeoutMs: timeoutMs || CODE_MODE_SANDBOX_TIMEOUT_MS,
    source: approvalOptions?.source,
    mcpAuthMethod: approvalOptions?.mcpAuthMethod,
    approvedPolicyIds: approvalOptions?.approvedPolicyIds,
    approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
    createdAt: new Date().toISOString(),
  }
}

function approvalContinuationArguments(mcpServer: McpServer, approvalId: string): NonNullable<ApprovalRequiredPayload['continuation']>['arguments'] {
  const waitForApprovalSeconds = resolveCodeModeApprovalWaitSeconds(mcpServer.settings)
  return {
    approvalId,
    ...(waitForApprovalSeconds > 0 ? { waitForApprovalSeconds } : {}),
  }
}

function withApprovalContinuationHint(mcpServer: McpServer, result: ToolResult, payload: ApprovalRequiredPayload): ToolResult {
  const approvals = approvalPayloadsFromPayload(payload)
  const primary = payload.approval
  const continuationArguments = approvalContinuationArguments(mcpServer, primary.id)
  const waitForApprovalSeconds = continuationArguments.waitForApprovalSeconds || 0
  const enriched: ApprovalRequiredPayload = {
    ...payload,
    approvals: approvals.length > 1 ? approvals : payload.approvals,
    approval_url: primary.hostedApprovalUrl || primary.dashboardUrl || primary.approvalUrl || null,
    continue_with: continuationArguments,
    continuation: {
      tool: 'weavz_execute',
      arguments: continuationArguments,
    },
    message: [
      approvals.length > 1
        ? `This Code Mode run is waiting for ${approvals.length} approvals before Weavz can finish it.`
        : 'This Code Mode run is waiting for approval before Weavz can finish it.',
      waitForApprovalSeconds > 0
        ? `Agent next action: do not end your turn and do not wait for the user to say done. Immediately call weavz_execute with ${JSON.stringify(continuationArguments)} now so Weavz polls up to ${waitForApprovalSeconds} seconds while the user approves.`
        : null,
      waitForApprovalSeconds > 0
        ? 'Keep the approval link visible to the user, but polling is how this gate is meant to clear.'
        : 'Show the approval link to the user, then continue with the approvalId after approval.',
      waitForApprovalSeconds > 0
        ? 'If the continuation returns approval_pending, call the returned continuation again up to 3 times before yielding.'
        : null,
      approvals.length > 1
        ? `After each approval, continue with the returned approvalId; Weavz will point to any remaining approval.`
        : `After approval, use the approvalId "${primary.id}" to fetch the result.`,
      'Do not pass code again for the same approved run.',
    ].filter((part): part is string => Boolean(part)).join(' '),
  }
  const presentation = buildApprovalRequiredPresentation(enriched) as McpPresentation
  return {
    ...result,
    structuredContent: presentation,
    content: [{ type: 'text', text: formatApprovalRequiredText(presentation) }],
    isError: false,
  }
}

function markExecutionStatus(result: ToolResult, status: CodeModeExecutionStatus): ToolResult {
  Object.defineProperty(result, '__weavzExecutionStatus', {
    value: status,
    enumerable: false,
    configurable: true,
  })
  return result
}

function markSandboxRan(result: ToolResult): ToolResult {
  Object.defineProperty(result, '__weavzSandboxRan', {
    value: true,
    enumerable: false,
    configurable: true,
  })
  return result
}

function markCodeRunDetails(result: ToolResult, actionsExecuted: ActionTrace[]): ToolResult {
  Object.defineProperty(result, '__weavzActionsExecuted', {
    value: actionsExecuted,
    enumerable: false,
    configurable: true,
  })
  return result
}

function markSandboxRunDetails(result: ToolResult, sandboxResult: SandboxResult): ToolResult {
  markSandboxRan(result)
  Object.defineProperty(result, '__weavzSandboxDurationMs', {
    value: sandboxResult.sandboxDurationMs ?? sandboxResult.duration,
    enumerable: false,
    configurable: true,
  })
  if (sandboxResult.sandboxTimings) {
    Object.defineProperty(result, '__weavzSandboxTimings', {
      value: sandboxResult.sandboxTimings,
      enumerable: false,
      configurable: true,
    })
  }
  return markCodeRunDetails(result, sandboxResult.actionsExecuted)
}
