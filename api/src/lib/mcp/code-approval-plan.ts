import { hashApprovalValue } from '@weavz/core/approvals'
import type { McpServer, McpServerTool } from '@weavz/core/db'
import { codeSafeName } from './code-names'

export interface CodeRunToolPlanItem {
  integrationName: string
  integrationAlias: string
  actionName: string
  namespace: string
  matched: boolean
  approvalPolicyId?: string
  approvalPolicyName?: string
  approvalAccessMode?: string
}

export interface CodeRunApprovalGroup {
  approvalPolicyId: string
  approvalPolicyName: string
  approvalAccessMode: string
  tools: CodeRunToolPlanItem[]
}

export interface CodeRunActionGrant {
  policyId: string
  integrationName: string
  integrationAlias: string | null
  actionName: string
}

export interface CodeRunApprovalInput {
  type: 'mcp_code_batch_run'
  codeRunId: string
  serverId: string
  serverName: string
  workspaceId: string | null
  code: string
  codeHash: string
  toolSurfaceHash: string
  intentSummary: string
  impactSummary: string[]
  predictedTools: CodeRunToolPlanItem[]
  approvalRequiredTools?: CodeRunToolPlanItem[]
  approvalGroups?: CodeRunApprovalGroup[]
  availableApps: Array<{ integrationName: string; integrationAlias: string; actionCount: number }>
  externalDomains: string[]
  storageIndicators: string[]
  analysisConfidence?: 'exact' | 'partial' | 'dynamic'
  dynamicSignals?: string[]
  limitations: string[]
  triggeredAction?: {
    integrationName: string
    integrationAlias: string
    actionName: string
    input?: unknown
  }
}

type ToolSurfaceItem = {
  integrationName: string
  integrationAlias: string
  actionName: string
  sourceWorkspaceIntegrationId: string | null
  connectionId: string | null
  partialIds: unknown
  inputDefaults: unknown
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function createCodeHash(code: string): Promise<string> {
  return hashApprovalValue({ code })
}

export async function createToolSurfaceHash(serverTools: McpServerTool[]): Promise<string> {
  const surface = serverTools
    .map((tool): ToolSurfaceItem => ({
      integrationName: tool.integrationName,
      integrationAlias: tool.integrationAlias,
      actionName: tool.actionName,
      sourceWorkspaceIntegrationId: tool.sourceWorkspaceIntegrationId || null,
      connectionId: tool.connectionId || null,
      partialIds: tool.partialIds || null,
      inputDefaults: tool.inputDefaults || null,
    }))
    .sort((a, b) => `${a.integrationAlias}.${a.actionName}`.localeCompare(`${b.integrationAlias}.${b.actionName}`))
  return hashApprovalValue(surface)
}

async function createCodeRunId(serverId: string, codeHash: string, toolSurfaceHash: string): Promise<string> {
  const hash = await hashApprovalValue({ serverId, codeHash, toolSurfaceHash })
  return `crun_${hash.slice(0, 32)}`
}

function codeMentionsTool(code: string, tool: McpServerTool): boolean {
  const namespace = codeSafeName(tool.integrationAlias)
  const action = codeSafeName(tool.actionName)
  const patterns = [
    new RegExp(`\\bweavz\\s*\\.\\s*${escapeRegex(namespace)}\\s*\\.\\s*${escapeRegex(action)}\\s*\\(`),
    new RegExp(`\\bweavz\\s*\\[\\s*['"\`]${escapeRegex(namespace)}['"\`]\\s*\\]\\s*\\.\\s*${escapeRegex(action)}\\s*\\(`),
    new RegExp(`\\bweavz\\s*\\.\\s*${escapeRegex(namespace)}\\s*\\[\\s*['"\`]${escapeRegex(action)}['"\`]\\s*\\]\\s*\\(`),
  ]
  return patterns.some(pattern => pattern.test(code))
}

function extractDomains(code: string): string[] {
  const domains = new Set<string>()
  const urlPattern = /https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?:[/:?#]|$)/gi
  let match: RegExpExecArray | null
  while ((match = urlPattern.exec(code))) {
    domains.add(match[1].toLowerCase())
  }
  return [...domains].sort()
}

function storageIndicatorsFor(code: string, predictedTools: CodeRunToolPlanItem[]): string[] {
  const indicators: string[] = []
  if (predictedTools.some(tool => tool.integrationName === 'storage')) indicators.push('storage')
  if (predictedTools.some(tool => tool.integrationName === 'kv-store')) indicators.push('kv-store')
  if (/\b(write_file|put|upload|download|get_download_url)\b/.test(code)) indicators.push('write-or-share')
  if (/\b(scope\s*:\s*['"`]workspace['"`]|scope\s*:\s*['"`]external['"`])/.test(code)) indicators.push('non-user-scope')
  return unique(indicators)
}

function dynamicToolAccessSignalsFor(code: string): string[] {
  const signals: string[] = []
  if (/\bweavz\s*\[\s*(?!['"`])/.test(code)) {
    signals.push('Uses a dynamic integration alias lookup on weavz.')
  }
  if (/\bweavz\s*(?:\.\s*[a-zA-Z_$][\w$]*|\[\s*['"`][^'"`]+['"`]\s*\])\s*\[\s*(?!['"`])/.test(code)) {
    signals.push('Uses a dynamic action lookup on a weavz integration.')
  }
  if (/\bObject\.(keys|values|entries|getOwnPropertyNames)\s*\(\s*weavz\s*\)/.test(code)) {
    signals.push('Enumerates the available weavz integrations at runtime.')
  }
  if (/\bfor\s*\([^)]*\bin\s+weavz\s*\)/.test(code)) {
    signals.push('Loops over the weavz integration namespace.')
  }
  if (/\bReflect\.(get|ownKeys)\s*\(\s*weavz\b/.test(code)) {
    signals.push('Uses Reflect against the weavz integration namespace.')
  }
  return unique(signals)
}

function impactSummaryFor(
  predictedTools: CodeRunToolPlanItem[],
  externalDomains: string[],
  storageIndicators: string[],
  availableApps: Array<{ integrationName: string; integrationAlias: string; actionCount: number }>,
  dynamicSignals: string[],
): string[] {
  const summary: string[] = []
  if (predictedTools.length > 0) {
    summary.push(`Likely calls ${predictedTools.length} MCP Code Mode action${predictedTools.length === 1 ? '' : 's'} across ${unique(predictedTools.map(tool => tool.integrationAlias)).length} app${unique(predictedTools.map(tool => tool.integrationAlias)).length === 1 ? '' : 's'}.`)
  } else {
    summary.push(`Static analysis did not identify exact action calls. If approved, the run can call any enabled action on this MCP server (${availableApps.length} app${availableApps.length === 1 ? '' : 's'}).`)
  }
  if (dynamicSignals.length > 0) {
    summary.push(`Dynamic tool access detected; exact action calls may be discovered during execution and can require follow-up approval.`)
  }
  if (externalDomains.length > 0) summary.push(`References external domain${externalDomains.length === 1 ? '' : 's'}: ${externalDomains.join(', ')}.`)
  if (storageIndicators.includes('storage')) summary.push('May read, write, or share files through the Storage integration.')
  if (storageIndicators.includes('kv-store')) summary.push('May read or write durable key-value data.')
  if (storageIndicators.includes('non-user-scope')) summary.push('Attempts to pass persistence scope in action input; state scope is controlled by workspace integration settings.')
  return summary
}

export async function buildCodeRunApprovalInput(
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  code: string,
  triggeredAction?: CodeRunApprovalInput['triggeredAction'],
): Promise<CodeRunApprovalInput> {
  const codeHash = await createCodeHash(code)
  const toolSurfaceHash = await createToolSurfaceHash(serverTools)
  const predictedTools = serverTools
    .filter(tool => codeMentionsTool(code, tool))
    .map((tool): CodeRunToolPlanItem => ({
      integrationName: tool.integrationName,
      integrationAlias: tool.integrationAlias,
      actionName: tool.actionName,
      namespace: `weavz.${codeSafeName(tool.integrationAlias)}.${codeSafeName(tool.actionName)}`,
      matched: true,
    }))

  const appCounts = new Map<string, { integrationName: string; integrationAlias: string; actionCount: number }>()
  for (const tool of serverTools) {
    const key = tool.integrationAlias
    const item = appCounts.get(key) || { integrationName: tool.integrationName, integrationAlias: tool.integrationAlias, actionCount: 0 }
    item.actionCount += 1
    appCounts.set(key, item)
  }
  const availableApps = [...appCounts.values()].sort((a, b) => a.integrationAlias.localeCompare(b.integrationAlias))
  const externalDomains = extractDomains(code)
  const storageIndicators = storageIndicatorsFor(code, predictedTools)
  const dynamicSignals = dynamicToolAccessSignalsFor(code)
  const analysisConfidence = dynamicSignals.length > 0
    ? 'dynamic'
    : predictedTools.length > 0
      ? 'exact'
      : 'partial'

  return {
    type: 'mcp_code_batch_run',
    codeRunId: await createCodeRunId(mcpServer.id, codeHash, toolSurfaceHash),
    serverId: mcpServer.id,
    serverName: mcpServer.name,
    workspaceId: mcpServer.workspaceId || null,
    code,
    codeHash,
    toolSurfaceHash,
    intentSummary: predictedTools.length > 0
      ? `Review one MCP Code Mode run that may call ${unique(predictedTools.map(tool => tool.integrationAlias)).join(', ')}.`
      : 'Review one MCP Code Mode run with dynamically determined action calls.',
    impactSummary: impactSummaryFor(predictedTools, externalDomains, storageIndicators, availableApps, dynamicSignals),
    predictedTools,
    availableApps,
    externalDomains,
    storageIndicators,
    analysisConfidence,
    dynamicSignals,
    limitations: [
      analysisConfidence === 'dynamic'
        ? 'Static analysis found dynamic tool access. Runtime approval checks remain active and may pause this run again if new policy-gated actions are reached.'
        : 'This is a static preflight summary. Dynamic JavaScript can choose different branches at runtime.',
      'Approval resumes the exact stored code against the same MCP server and tool surface.',
    ],
    triggeredAction,
  }
}
