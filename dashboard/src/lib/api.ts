// Typed API client for Weavz backend

import { listAllWorkspacePages } from '@/lib/dashboard-workspaces'
import { DASHBOARD_AUTHORITY_CHANGED_EVENT } from '@/lib/dashboard-authority'
import { clearDashboardClientState } from '@/lib/query-client'
import { formatApiErrorMessage } from '@/lib/api-error-messages'
import { clearDashboardRouteCache, loadDashboardResource } from '@/lib/dashboard-route-cache'
import type { SkillsClient } from '@/components/skills/types'

const API_BASE = import.meta.env.VITE_API_URL || ''

export class ApiError extends Error {
  public rawMessage: string

  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(formatApiErrorMessage(code, message))
    this.rawMessage = message
    this.name = 'ApiError'
  }
}

function isTransportFailure(error: unknown) {
  if (error instanceof DOMException && error.name === 'NetworkError') return true
  return error instanceof TypeError && /^(failed to fetch|fetch failed|load failed|networkerror when attempting to fetch resource\.?|terminated)$/i.test(error.message)
}

function waitForGetRetry(signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, 250)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: RequestInit,
): Promise<T> {
  const url = `${API_BASE}${path}`
  const { headers: optionHeaders, ...fetchOptions } = options ?? {}
  const headers = new Headers(optionHeaders)
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'XMLHttpRequest')

  if (body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const init: RequestInit = {
    ...fetchOptions,
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: fetchOptions.credentials ?? 'include',
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      init.signal?.throwIfAborted()
      const res = await fetch(url, init)
      if (!res.ok) {
        if (res.status === 401 && !path.startsWith('/api/v1/auth/') && !path.startsWith('/api/auth/')) {
          clearDashboardClientState()
          redirectToLoginWithCurrentPath()
        }
        const data = await res.json().catch(() => ({}))
        if (res.status === 403 && data.code === 'ORG_MANAGER_REQUIRED') window.dispatchEvent(new Event(DASHBOARD_AUTHORITY_CHANGED_EVENT))
        throw new ApiError(
          res.status,
          data.code || 'UNKNOWN',
          data.error || res.statusText,
          data.details,
        )
      }

      if (method !== 'GET') clearDashboardRouteCache()
      if (res.status === 204) return undefined as T
      // A connection can reset after headers arrive, while reading the body.
      return await res.json()
    } catch (error) {
      if (method !== 'GET' || attempt > 0 || init.signal?.aborted || !isTransportFailure(error)) throw error
      await waitForGetRetry(init.signal)
    }
  }
}

function get<T>(path: string, options?: RequestInit) {
  // Explicit request options (for example cancellation or no-store) retain
  // their own fetch lifecycle instead of sharing another caller's request.
  if (options) return request<T>('GET', path, undefined, options)
  return loadDashboardResource(path, () => request<T>('GET', path))
}

function post<T>(path: string, body?: unknown, options?: RequestInit) {
  return request<T>('POST', path, body, options)
}

async function postForm<T>(path: string, body: FormData, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${path}`
  const { headers: optionHeaders, ...fetchOptions } = options ?? {}
  const headers = new Headers(optionHeaders)
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'XMLHttpRequest')

  const res = await fetch(url, {
    ...fetchOptions,
    method: 'POST',
    headers,
    body,
    credentials: fetchOptions.credentials ?? 'include',
  })

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/v1/auth/') && !path.startsWith('/api/auth/')) {
      clearDashboardClientState()
      redirectToLoginWithCurrentPath()
    }
    const data = await res.json().catch(() => ({}))
    if (res.status === 403 && data.code === 'ORG_MANAGER_REQUIRED') window.dispatchEvent(new Event(DASHBOARD_AUTHORITY_CHANGED_EVENT))
    throw new ApiError(
      res.status,
      data.code || 'UNKNOWN',
      data.error || res.statusText,
      data.details,
    )
  }

  clearDashboardRouteCache()
  if (res.status === 204) return undefined as T
  return res.json()
}

function patch<T>(path: string, body: unknown, options?: RequestInit) {
  return request<T>('PATCH', path, body, options)
}

function del<T>(path: string, options?: RequestInit) {
  return request<T>('DELETE', path, undefined, options)
}

function redirectToLoginWithCurrentPath() {
  const loginUrl = new URL('/login', window.location.origin)
  const currentUrl = new URL(window.location.href)
  if (currentUrl.pathname !== '/login') {
    loginUrl.searchParams.set('callbackURL', currentUrl.toString())
  }
  if (currentUrl.searchParams.get('intent') === 'setup') {
    loginUrl.searchParams.set('mode', 'signup')
  }
  window.location.href = loginUrl.toString()
}

// ── Types ──────────────────────────────────────────────────────────────

export interface User {
  id: string
  name: string
  email: string
  image: string | null
}

export interface Org {
  id: string
  name: string
  slug: string
  role: string
}

export interface OrgFull {
  id: string
  name: string
  slug: string
  createdAt: string
  updatedAt: string
}

export interface AuthMe {
  user: User
  activeOrg: Org | null
  orgs: Org[]
  isProductAdmin?: boolean
}

export interface AuthProviders {
  email: boolean
  github: boolean
  google: boolean
  microsoft?: boolean
  apple: boolean
}

export interface Workspace {
  mcpServer?: {
    id: string
    mode: 'TOOLS' | 'CODE'
    authMode: 'oauth' | 'bearer' | 'oauth_and_bearer'
    endUserAccess: 'restricted' | 'open'
    allowWorkspaceMembers: boolean
    mcpEndpoint: string
  } | null
  id: string
  orgId: string
  name: string
  slug: string
  createdAt: string
  updatedAt: string
}

export interface Connection {
  id: string
  externalId: string
  displayName: string
  integrationName: string
  authMethodKey: string | null
  type: string
  status: string
  scope: string
  workspaceId: string | null
  endUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface OAuthApp {
  id: string
  integrationName: string
  displayName: string | null
  clientId: string
  authUrl: string | null
  tokenUrl: string | null
  scope: string | null
  orgId: string | null
  createdAt: string
  isPlatform?: boolean
  isOverridden?: boolean
  isOverride?: boolean
}

export interface CustomOAuthAppsQuota {
  current: number
  limit: number | null
  plan: string
  canUseTenantApps: boolean
  canCreateMore: boolean
}

export interface ApiKeyPermissions {
  scope: 'org' | 'workspace'
  workspaceIds?: string[]
  approvals?: {
    decide?: boolean
  }
}

export interface ApiKey {
  id: string
  orgId: string
  name: string
  keyPrefix: string
  permissions: ApiKeyPermissions | null
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

export interface Member {
  id: string
  organizationId: string
  userId: string
  role: string
  createdAt: string
  userName: string | null
  userEmail: string | null
  userImage: string | null
}

export interface Invitation {
  id: string
  email: string
  organizationId: string
  role: string
  status: 'pending' | 'accepted' | 'rejected' | 'canceled'
  expiresAt: string | Date
  createdAt: string | Date
}

export interface TriggerSource {
  id: string
  orgId: string
  triggerType: string
  integrationName: string
  triggerName: string
  workspaceId?: string | null
  workspaceIntegrationId?: string | null
  webhookUrl?: string
  callbackUrl: string
  simulate: boolean
  createdAt: string
  lastDelivery?: {
    status: string
    httpStatus: number | null
    errorMessage: string | null
    attempt: number
    createdAt: string
    deliveredAt: string | null
  } | null
}

export interface McpServer {
  isCanonical?: boolean
  allowWorkspaceMembers?: boolean
  id: string
  orgId: string
  workspaceId: string | null
  name: string
  description: string | null
  mode: 'TOOLS' | 'CODE'
  settings: McpServerSettings
  authMode: 'oauth' | 'bearer' | 'oauth_and_bearer'
  endUserAccess: 'restricted' | 'open'
  auth?: {
    oauthEnabled: boolean
    bearerEnabled: boolean
    staticBearerEnabled?: boolean
    endUserBearerTokensEnabled?: boolean
    accessTokensEnabled?: boolean
  }
  createdBy: string
  endUserId?: string | null
  createdAt: string
  updatedAt: string
  mcpEndpoint: string
}

export interface McpServerSettings {
  codeMode?: {
    approvalWaitSeconds?: number
  }
  mcpApp?: {
    enabled?: boolean
  }
}

export interface McpServerTool {
  id: string
  mcpServerId: string
  integrationName: string
  integrationAlias: string
  actionName: string
  toolType: string
  connectionId: string | null
  sourceWorkspaceIntegrationId: string | null
  displayName: string | null
  description: string | null
  inputDefaults: Record<string, unknown> | null
  partialIds: string[] | null
  sortOrder: number
}

export interface IntegrationProperty {
  type: string
  displayName: string
  description?: string
  required: boolean
  defaultValue?: unknown
  refreshers?: string[]
  refreshOnSearch?: boolean
  options?: {
    disabled?: boolean
    placeholder?: string
    options: Array<{ label: string; value: unknown }>
  }
  properties?: Record<string, IntegrationProperty>
}

export interface IntegrationAuthConfig {
  key?: string
  type: string
  displayName: string
  description?: string
  required: boolean
  props?: Record<string, IntegrationProperty>
  username?: { displayName: string; description?: string }
  password?: { displayName: string; description?: string }
  oauth2?: {
    authUrl: string
    tokenUrl: string
    scope: string[]
    pkce?: boolean
    extra?: Record<string, string>
  }
}

export interface IntegrationAuthOption extends IntegrationAuthConfig {
  key: string
}

export interface IntegrationAction {
  name: string
  displayName: string
  description: string
  requireAuth: boolean
  props: Record<string, IntegrationProperty>
}

export interface IntegrationTrigger {
  name: string
  displayName: string
  description: string
  type: string
  requireAuth: boolean
  props: Record<string, IntegrationProperty>
  sampleData?: unknown
}

/** Weavz 14-category taxonomy (mirrors packages/core/src/integrations/types.ts) */
export type WeavzIntegrationCategory =
  | 'AI' | 'ANALYTICS' | 'COMMERCE' | 'COMMUNICATION' | 'CONTENT_AND_FILES'
  | 'CUSTOMER_SUPPORT' | 'DEVELOPER_TOOLS' | 'FINANCE' | 'FORMS_AND_SURVEYS'
  | 'HR_AND_RECRUITING' | 'MARKETING' | 'PROJECT_MANAGEMENT' | 'PRODUCTIVITY'
  | 'SALES_AND_CRM'

export interface Integration {
  name: string
  displayName: string
  description: string
  logoUrl: string
  version: string
  categories: WeavzIntegrationCategory[]
  auth?: IntegrationAuthConfig
  authOptions?: IntegrationAuthOption[]
  actions: Record<string, IntegrationAction>
  triggers: Record<string, IntegrationTrigger>
  hasEvents: boolean
}

export interface IntegrationSummary {
  name: string
  displayName: string
  description: string
  logoUrl: string
  auth: { type: string } | null
  authOptions: Array<{ key: string; type: string; displayName: string }>
  categories: WeavzIntegrationCategory[]
  actionCount: number
  triggerCount: number
}

export interface DropdownState {
  disabled?: boolean
  placeholder?: string
  options: Array<{ label: string; value: unknown }>
}

export type AdvancedCodeSandboxPersistence = 'ephemeral' | 'persistent'
export type AdvancedCodeStorageMountScope = 'none' | 'end_user' | 'workspace' | 'external'
export type PersistenceScope = 'end_user' | 'workspace' | 'external'
export type LocalBrowserRuntime = 'chrome_extension' | 'managed_profile'

export interface AdvancedCodeSettings {
  timeoutSeconds: number
  sandboxPersistence: AdvancedCodeSandboxPersistence
  storageMountScope: AdvancedCodeStorageMountScope
  storageExternalId?: string
}

export interface PersistenceSettings {
  scope: PersistenceScope
  externalId?: string
}

export interface LocalBrowserSettings {
  runtime: LocalBrowserRuntime
}

export interface WorkspaceIntegrationSettings {
  advancedCode?: AdvancedCodeSettings
  persistence?: PersistenceSettings
  localBrowser?: LocalBrowserSettings
}

export interface WorkspaceIntegration {
  id: string
  workspaceId: string
  integrationName: string
  alias: string
  authMethodKey: string | null
  oauthAppMode: 'weavz_managed' | 'custom' | null
  oauthAppId: string | null
  connectionStrategy: 'fixed' | 'per_user' | 'per_user_with_fallback'
  connectionId: string | null
  displayName: string | null
  enabledActions: string[] | null
  settings: WorkspaceIntegrationSettings
  sortOrder: number
  createdAt: string
  updatedAt: string
  connectionStatus?: string | null
  connectionDisplayName?: string | null
  connectionExternalId?: string | null
}

export interface SetupTemplateIntegration {
  integrationName: string
  alias: string
  displayName: string
  connectionStrategy: 'fixed' | 'per_user' | 'per_user_with_fallback'
  reason: string
  logoUrl?: string | null
}

export interface SetupTemplateApprovalPolicy {
  name: string
  description: string
  priority?: number
  sources: ApprovalSource[]
  integrationAliases?: string[]
  integrationNames?: string[]
  actionNames?: string[]
  connectionStrategies?: Array<'fixed' | 'per_user' | 'per_user_with_fallback'>
  endUserMode?: ApprovalEndUserMode
  decision?: ApprovalPolicyDecision
  riskMode?: ApprovalRiskMode
  rules?: ApprovalPolicyRules
  timeoutSeconds?: number
  defaultOnTimeout?: ApprovalTimeoutDecision
  reuseWindowSeconds?: number
  approvalAccessMode?: ApprovalAccessMode
}

export interface SetupTemplate {
  id: string
  name: string
  category: string
  summary: string
  description: string
  icon: string
  accent: string
  tags: string[]
  audience: string
  estimatedMinutes: number
  highlights: string[]
  examples?: Array<{
    title: string
    prompt: string
    outcome: string
    integrationAliases: string[]
  }>
  integrations: SetupTemplateIntegration[]
  approvalPolicies?: SetupTemplateApprovalPolicy[]
  mcp: {
    name: string
    description: string
    mode: 'TOOLS' | 'CODE'
    authMode: 'oauth'
    endUserAccess: 'restricted' | 'open'
  }
}

export interface AppliedSetupTemplate {
  template: SetupTemplate
  workspace: Workspace
  integrations: WorkspaceIntegration[]
  approvalPolicies: ApprovalPolicy[]
  mcpServer: McpServer | null
  creatorEndUser?: EndUser | null
  toolCount: number
}

export interface WebhookSecret {
  integrationName: string
  createdAt: string
  updatedAt: string
}

export interface ActivityEvent {
  id: string
  orgId: string
  type: string
  integrationName: string | null
  actionName: string | null
  triggerName: string | null
  resourceId: string | null
  status: string
  duration: number | null
  userId: string | null
  workspaceId: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
}

export interface InputPartial {
  id: string
  orgId: string
  workspaceId: string
  integrationName: string
  workspaceIntegrationId: string | null
  integrationAlias: string | null
  actionName: string | null
  triggerName: string | null
  name: string
  description: string | null
  values: Record<string, unknown>
  enforcedKeys: string[]
  isDefault: boolean
  createdAt: string
  updatedAt: string
}

export interface EndUser {
  id: string
  workspaceId: string
  externalId: string
  displayName?: string | null
  email?: string | null
  metadata?: Record<string, unknown> | null
  connectionCount?: number
  type: 'external' | 'member'
  createdAt: string
  updatedAt: string
}

export type ApprovalSource = 'rest' | 'sdk' | 'mcp_tools' | 'mcp_code' | 'playground' | 'trigger'
export type ApprovalRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'canceled' | 'consumed'
export type ApprovalPolicyDecision = 'require_approval' | 'notify_only' | 'block' | 'auto_approve'
export type ApprovalRiskMode = 'always' | 'rules' | 'model_assisted'
export type ApprovalEndUserMode = 'any' | 'end_user_present' | 'no_end_user'
export type ApprovalTimeoutDecision = 'reject' | 'expire'
export type ApprovalAccessMode = 'dashboard_only' | 'dashboard_and_hosted_link' | 'hosted_link_only'

export interface ApprovalApproverSpec {
  type: 'org_role' | 'dashboard_user' | 'end_user' | 'webhook'
  roles?: Array<'owner' | 'admin' | 'member'>
  userIds?: string[]
  webhookUrl?: string
}

export interface ApprovalPolicyRules {
  actionCategories?: string[]
  amountThresholds?: Array<{ path: string; gte?: number; gt?: number }>
  recipientAllowlist?: string[]
  recipientDenylist?: string[]
  domainAllowlist?: string[]
  domainDenylist?: string[]
  storagePathPrefixes?: string[]
  [key: string]: unknown
}

export interface ApprovalPolicyInput {
  workspaceId?: string | null
  name: string
  description?: string | null
  enabled?: boolean
  priority?: number
  sources?: ApprovalSource[]
  mcpServerIds?: string[]
  workspaceIntegrationIds?: string[]
  integrationAliases?: string[]
  integrationNames?: string[]
  actionNames?: string[]
  connectionStrategies?: Array<'fixed' | 'per_user' | 'per_user_with_fallback'>
  endUserMode?: ApprovalEndUserMode
  decision?: ApprovalPolicyDecision
  riskMode?: ApprovalRiskMode
  rules?: ApprovalPolicyRules
  approvers?: ApprovalApproverSpec[]
  timeoutSeconds?: number
  defaultOnTimeout?: ApprovalTimeoutDecision
  reuseWindowSeconds?: number
  approvalAccessMode?: ApprovalAccessMode
  metadata?: Record<string, unknown>
}

export interface ApprovalPolicy extends Required<Omit<ApprovalPolicyInput, 'workspaceId' | 'description' | 'metadata'>> {
  id: string
  orgId: string
  workspaceId: string | null
  description: string | null
  metadata: Record<string, unknown> | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export interface ApprovalInputPreview {
  json: unknown
  redactedPaths: string[]
  truncated: boolean
}

export interface ApprovalWebhookDelivery {
  id: string
  eventType: string
  callbackUrl: string
  attempt: number
  status: 'pending' | 'success' | 'failed' | 'retrying' | string
  httpStatus: number | null
  errorMessage: string | null
  createdAt: string
  deliveredAt: string | null
}

export interface ApprovalCodeRunToolPlanItem {
  integrationName: string
  integrationAlias: string
  actionName: string
  namespace: string
  matched: boolean
  approvalPolicyId?: string
  approvalPolicyName?: string
  approvalAccessMode?: ApprovalAccessMode | string
}

export interface ApprovalCodeRunGroup {
  approvalPolicyId: string
  approvalPolicyName: string
  approvalAccessMode: ApprovalAccessMode | string
  tools: ApprovalCodeRunToolPlanItem[]
}

export interface ApprovalCodeRunPreview {
  type: 'mcp_code_batch_run'
  serverId?: string
  serverName?: string
  workspaceId?: string | null
  code?: string
  codeHash?: string
  toolSurfaceHash?: string
  intentSummary?: string
  impactSummary?: string[]
  predictedTools?: ApprovalCodeRunToolPlanItem[]
  approvalRequiredTools?: ApprovalCodeRunToolPlanItem[]
  approvalGroups?: ApprovalCodeRunGroup[]
  availableApps?: Array<{ integrationName: string; integrationAlias: string; actionCount: number }>
  externalDomains?: string[]
  storageIndicators?: string[]
  analysisConfidence?: 'exact' | 'partial' | 'dynamic' | string
  dynamicSignals?: string[]
  limitations?: string[]
  triggeredAction?: {
    integrationName: string
    integrationAlias: string
    actionName: string
    input?: unknown
  }
}

export interface ApprovalRequest {
  id: string
  policyId: string | null
  orgId: string
  workspaceId: string | null
  endUserId: string | null
  source: ApprovalSource
  status: ApprovalRequestStatus
  mcpServerId: string | null
  mcpMode: 'TOOLS' | 'CODE' | null
  mcpAuthMode: 'oauth' | 'bearer' | 'oauth_and_bearer' | null
  workspaceIntegrationId: string | null
  integrationName: string
  integrationAlias: string | null
  actionName: string
  connectionStrategy: 'fixed' | 'per_user' | 'per_user_with_fallback' | null
  connectionScopeSummary: string | null
  partialIds: string[]
  enforcedKeys: string[]
  inputHash: string | null
  inputPreview: ApprovalInputPreview | Record<string, unknown> | null
  redactedPaths: string[]
  riskScore: number | null
  riskCategory: string | null
  riskReasons: string[]
  approverSpec: ApprovalApproverSpec[]
  defaultOnTimeout?: ApprovalTimeoutDecision
  approvalAccessMode: ApprovalAccessMode
  approvalUrl: string | null
  hostedApprovalUrl?: string | null
  dashboardUrl?: string | null
  externalCorrelationId: string | null
  idempotencyKey: string | null
  requestedByType: string | null
  requestedById: string | null
  decidedAt: string | null
  consumedAt: string | null
  expiresAt: string
  createdAt: string
  updatedAt: string
  webhookDeliveries?: ApprovalWebhookDelivery[]
  reviewAccess?: { canDecide: boolean; reason?: string; code?: string }
}

export interface ApprovalDecisionResult {
  approval: ApprovalRequest
  receipt: { id: string; expiresAt: string } | null
}

// ── Billing Types ─────────────────────────────────────────────────────

export interface PlanLimits {
  actions: number | null
  connections: number | null
  mcpServers: number | null
  workspaces: number | null
  members: number | null
  apiKeys: number | null
  endUsers: number | null
  customOAuthApps: number | null
  rateLimit: number | null
  sandboxDurationSeconds: number | null
  sandboxTotalSeconds: number | null
  pollingMinIntervalMinutes: number | null
  activityRetentionDays: number | null
  storageBytes: number | null
  kvEntries: number | null
  emailsPerDay: number | null
}

export interface BillingPlanDetails {
  name: string
  displayName: string
  price: number | null
  annualPrice: number | null
  description: string
  features: string[]
  purchaseMode: 'free' | 'self_serve' | 'contact'
  checkout: { monthly: boolean; annual: boolean }
  limits: PlanLimits
}

export interface BillingSubscription {
  id: string
  plan?: string
  stripeSubscriptionId?: string | null
  status: string
  periodStart: string | null
  periodEnd: string | null
  cancelAtPeriodEnd: boolean | null
  trialEnd: string | null
  billingInterval: string | null
}

export interface BillingTrial {
  id: string
  plan: 'pro' | 'team' | 'scale'
  startsAt: string
  expiresAt: string
  days: number
}

export interface BillingPlanResponse {
  orgId: string
  plan: string
  limits: PlanLimits
  subscription: BillingSubscription | null
  trial: BillingTrial | null
  billingEnabled: boolean
  hasBillingHistory?: boolean
}

export interface UsageSummary {
  actionExecutions: number
  codeExecutions: number
  sandboxSeconds: number
  extraActionsQuota: number
  extraSandboxSeconds: number
  extraStorageBytes: number
  extraKvEntries: number
}

export interface ActionAddon {
  id: string
  name: string
  description: string
  price: number
  unit: string
  amount: number
  minPlan?: string
  available?: boolean
  requiredPlan?: string | null
}

export interface ResourceOverages {
  connections: number
  mcpServers: number
  workspaces: number
  members: number
  estimatedMonthlyCents: number
}

export interface ResourceCounts {
  connections: number
  mcpServers: number
  workspaces: number
  members: number
  apiKeys: number
  endUsers: number
  customOAuthApps: number
  kvEntries: number
  storageBytes: number
  activeConnectionsThisMonth?: number
}

export interface BillingUsageResponse {
  usage: UsageSummary
  resources: ResourceCounts
  limits: PlanLimits
  plan: string
  overages: ResourceOverages
  spendCapCents: number | null
}

export interface BillingVoucherRedeemResponse {
  success: boolean
  message: string
  voucher: {
    id: string
    name: string
    type: string
    plan: string | null
    addonId: string | null
    quantity: number
    durationMonths: number
  }
  grant: {
    id: string
    type: string
    plan: string | null
    addonId: string | null
    quantity: number
    startsAt: string
    expiresAt: string
  }
}

export interface BillingTrialStartResponse {
  success: boolean
  status: 'created' | 'active' | 'upgraded'
  message: string
  trial: BillingTrial
}

// ── Internal Product Admin Types ─────────────────────────────────────

export interface AdminPlanLimitSummary {
  actions: number | null
  connections: number | null
  mcpServers: number | null
  workspaces: number | null
  members: number | null
  apiKeys: number | null
  endUsers: number | null
  storageBytes: number | null
  kvEntries: number | null
}

export interface AdminOverviewMetrics {
  organizations: number
  activeOrganizations30d: number
  users: number
  productAdminUsers: number
  memberOnlyUsers: number
  members: number
  orgAdminUsers: number
  activeEntitlementGrants: number
  activePlanGrants: number
  activeAddonGrants: number
  workspaces: number
  suspendedWorkspaces: number
  activeConnections: number
  connectionsNeedingAttention: number
  mcpServers: number
  codeMcpServers: number
  apiKeys: number
  triggers: number
  endUsers: number
  pendingApprovals: number
  actionExecutionsThisMonth: number
  codeExecutionsThisMonth: number
  sandboxSecondsThisMonth: number
}

export interface AdminOrganizationSummary {
  id: string
  name: string
  slug: string | null
  createdAt: string
  updatedAt: string | null
  plan: string
  subscriptionStatus: string | null
  periodEnd: string | null
  billingInterval: string | null
  activePlanGrant: string | null
  activePlanGrantExpiresAt: string | null
  activeGrantCount: number
  activeAddonGrantCount: number
  status: 'active' | 'attention' | 'quiet' | string
  workspaceCount: number
  suspendedWorkspaceCount: number
  memberCount: number
  adminMemberCount: number
  ownerMemberCount: number
  ownerEmails: string | null
  adminEmails: string | null
  connectionCount: number
  connectionAttentionCount: number
  mcpServerCount: number
  suspendedMcpServerCount: number
  apiKeyCount: number
  endUserCount: number
  triggerCount: number
  pendingApprovalCount: number
  actionExecutionsThisMonth: number
  codeExecutionsThisMonth: number
  usageUpdatedAt: string | null
  lastActivityAt: string | null
  planLimits: AdminPlanLimitSummary
}

export interface AdminWorkspaceSummary {
  id: string
  orgId: string
  orgName: string
  name: string
  slug: string
  suspended: boolean
  suspendedAt: string | null
  suspendReason: string | null
  createdAt: string
  updatedAt: string
  integrationCount: number
  connectionCount: number
  connectionAttentionCount: number
  mcpServerCount: number
  triggerCount: number
  endUserCount: number
  lastActivityAt: string | null
}

export interface AdminUserSummary {
  id: string
  name: string
  email: string
  image: string | null
  emailVerified: boolean
  createdAt: string
  updatedAt: string
  orgCount: number
  adminOrgCount: number
  roles: string | null
  lastJoinedAt: string | null
  isProductAdmin: boolean
}

export interface AdminPlanSummary {
  plan: string
  organizationCount: number
  activeSubscriptionCount: number
  nonActiveSubscriptionCount: number
  actionExecutionsThisMonth: number
  codeExecutionsThisMonth: number
  latestPeriodEnd: string | null
  limits: AdminPlanLimitSummary
}

export interface AdminActivitySummary {
  id: string
  orgId: string
  orgName: string | null
  workspaceId: string | null
  workspaceName: string | null
  type: string
  integrationName: string | null
  actionName: string | null
  triggerName: string | null
  resourceId: string | null
  status: string
  duration: number | null
  userId: string | null
  createdAt: string
}

export interface AdminIntegrationHealthSummary {
  integrationName: string
  totalConnections: number
  activeConnections: number
  attentionConnections: number
  organizationCount: number
  lastUsedAt: string | null
  latestCreatedAt: string | null
}

export interface AdminMcpHealthSummary {
  mode: 'TOOLS' | 'CODE' | string
  authMode: string
  total: number
  suspended: number
  organizationCount: number
  latestCreatedAt: string | null
}

export interface AdminApiKeyHealthSummary {
  total: number
  used: number
  neverUsed: number
  expired: number
  usedLast30d: number
  latestUsedAt: string | null
  latestCreatedAt: string | null
}

export interface AdminWebhookHealthSummary {
  last7d: number
  pending: number
  retrying: number
  failedLast24h: number
  successLast24h: number
  latestCreatedAt: string | null
  latestDeliveredAt: string | null
}

export interface AdminEntitlementGrant {
  id: string
  orgId: string
  orgName: string
  type: 'plan' | 'addon' | string
  plan: string | null
  addonId: string | null
  quantity: number
  startsAt: string | null
  expiresAt: string | null
  reason: string | null
  grantedBy: string | null
  grantedByEmail: string | null
  revokedAt: string | null
  revokedBy: string | null
  revokedByEmail: string | null
  createdAt: string | null
}

export interface AdminVoucherMetrics {
  totalVouchers: number
  activeVouchers: number
  revokedVouchers: number
  expiredVouchers: number
  exhaustedVouchers: number
  totalRedemptions: number
  redemptions7d: number
  redeemingOrganizations: number
}

export interface AdminVoucher {
  id: string
  codePrefix: string
  name: string
  redemptionMode: 'generic' | 'one_off' | string
  type: 'plan' | 'addon' | string
  plan: string | null
  addonId: string | null
  quantity: number
  durationMonths: number
  validFrom: string | null
  validUntil: string | null
  maxRedemptions: number | null
  redemptionCount: number
  targetOrgId: string | null
  targetOrgName: string | null
  reason: string | null
  createdBy: string | null
  createdByEmail: string | null
  revokedAt: string | null
  revokedBy: string | null
  revokedByEmail: string | null
  createdAt: string | null
  updatedAt: string | null
  lastRedeemedAt: string | null
  status: 'active' | 'scheduled' | 'expired' | 'exhausted' | 'revoked' | string
}

export interface AdminVoucherRedemption {
  id: string
  voucherId: string
  voucherName: string
  codePrefix: string
  voucherType: string
  plan: string | null
  addonId: string | null
  orgId: string
  orgName: string
  redeemedBy: string | null
  redeemedByEmail: string | null
  grantId: string | null
  metadata: Record<string, unknown> | null
  redeemedAt: string | null
}

export interface AdminVouchersResponse {
  generatedAt: string
  metrics: AdminVoucherMetrics
  vouchers: AdminVoucher[]
  redemptions: AdminVoucherRedemption[]
}

export type AdminCreateVoucherInput =
  | {
    type: 'plan'
    name: string
    code?: string
    redemptionMode: 'generic' | 'one_off'
    plan: 'pro' | 'team' | 'scale'
    durationMonths: number
    maxRedemptions?: number | null
    validUntil?: string | null
    targetOrgId?: string
    reason?: string
  }
  | {
    type: 'addon'
    name: string
    code?: string
    redemptionMode: 'generic' | 'one_off'
    addonId: string
    quantity: number
    durationMonths: number
    maxRedemptions?: number | null
    validUntil?: string | null
    targetOrgId?: string
    reason?: string
  }

export type AdminCreateEntitlementGrantInput =
  | {
    type: 'plan'
    plan: 'pro' | 'team' | 'scale' | 'enterprise'
    months: number
    reason?: string
  }
  | {
    type: 'addon'
    addonId: string
    quantity: number
    months: number
    reason?: string
  }

export interface AdminOverviewResponse {
  generatedAt: string
  billingEnabled: boolean
  admin: {
    user: User
  }
  adminEmails: string[]
  overview: AdminOverviewMetrics
  organizations: AdminOrganizationSummary[]
  workspaces: AdminWorkspaceSummary[]
  users: AdminUserSummary[]
  planSummaries: AdminPlanSummary[]
  entitlementGrants: AdminEntitlementGrant[]
  recentActivity: AdminActivitySummary[]
  integrationHealth: AdminIntegrationHealthSummary[]
  mcpHealth: AdminMcpHealthSummary[]
  apiKeyHealth: AdminApiKeyHealthSummary
  webhookHealth: AdminWebhookHealthSummary
}

// ── Auth ───────────────────────────────────────────────────────────────

export interface DashboardWorkspaceSummary {
  connections: number
  integrations: number
  needsConnection: number
  mcpServers: number
  triggers: number
  partials: number
}

export interface PersonalApp {
  available: boolean
  advanced: boolean
  workspaceIntegrationId: string
  alias: string
  integrationName: string
  displayName: string
  logoUrl: string | null
  connectionStrategy: 'per_user' | 'fixed' | 'per_user_with_fallback'
  requiresConnection: boolean
  connection: { id: string; displayName: string; status: string } | null
  connectionAmbiguous?: boolean
  connected: boolean
  shared: boolean
}
function skillQuery(input: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) if (value !== undefined && value !== '') query.set(key, String(value))
  return query.toString()
}

export const skillsApi: SkillsClient = {
  list: (input, options) => get(`/api/v1/skills?${skillQuery({ ...input })}`, { cache: 'no-store', signal: options?.signal }),
  get: (id, library, options) => get(`/api/v1/skills/${encodeURIComponent(id)}?${skillQuery({ ...library })}`, { cache: 'no-store', signal: options?.signal }),
  create: input => post('/api/v1/skills', input),
  update: (id, input) => request('PATCH', `/api/v1/skills/${encodeURIComponent(id)}`, input),
  delete: (id, input) => request('DELETE', `/api/v1/skills/${encodeURIComponent(id)}?${skillQuery({ ...input })}`),
}

export interface ProjectContextResponse {
  orgId: string
  status: 'ready' | 'needs_setup' | 'selection_required' | 'default_unavailable'
  workspace: Workspace | null
  candidates: Array<{ id: string; name: string }>
  canManage: boolean
}

export const api = {
  projectContext: {
    get: () => get<ProjectContextResponse>('/api/v1/organizations/project-context'),
    setup: (data: { workspaceId?: string } = {}) => post<ProjectContextResponse & { workspaceId: string }>('/api/v1/organizations/project-setup', data),
  },
  personal: {
    firstSuccess: (workspaceId: string) => get<{ verified: boolean; eventId?: string }>(`/api/v1/personal/first-success?${new URLSearchParams({ workspaceId })}`, { cache: 'no-store' }),
    emailPreferences: () => get<{ workspaceNotifications: boolean; setupReminders: boolean; remindersAvailable: boolean }>('/api/v1/personal/email-preferences', { cache: 'no-store' }),
    updateEmailPreferences: (data: { workspaceNotifications?: boolean; setupReminders?: boolean }) => request<{ workspaceNotifications: boolean; setupReminders: boolean; remindersAvailable: boolean }>('PUT', '/api/v1/personal/email-preferences', data),
    setup: () => post<{ orgId: string; workspaceId: string }>('/api/v1/personal/setup', {}),
    apps: (workspaceId: string, options: { tab?: 'all' | 'connected' | 'shared'; search?: string; limit?: number; offset?: number } = {}, requestOptions?: RequestInit) => {
      const query = new URLSearchParams({ workspaceId })
      for (const [key, value] of Object.entries(options)) if (value !== undefined && value !== '') query.set(key, String(value))
      return get<{ apps: PersonalApp[]; total: number; hasMore: boolean; canManageTeam: boolean }>(`/api/v1/personal/apps?${query}`, requestOptions)
    },
    connect: (data: { workspaceId: string; workspaceIntegrationId?: string; integrationName?: string; connectionStrategy?: 'per_user' | 'fixed'; authMethodKey?: string }) => post<{ token?: string; connectUrl?: string; expiresAt?: string; ready?: boolean }>('/api/v1/personal/apps/connect', data),
    disconnect: (data: { workspaceId: string; workspaceIntegrationId: string; connectionId: string }) => post<{ disconnected: boolean }>('/api/v1/personal/apps/disconnect', data),
  },
  // ── Internal Product Admin ─────────────────────────────────────────

  admin: {
    overview: () => get<AdminOverviewResponse>('/api/internal/admin/overview'),
    vouchers: () => get<AdminVouchersResponse>('/api/internal/admin/vouchers'),
    createVoucher: (data: AdminCreateVoucherInput) =>
      post<{ voucher: AdminVoucher; code: string }>('/api/internal/admin/vouchers', data),
    revokeVoucher: (voucherId: string) =>
      post<{ voucher: AdminVoucher }>(`/api/internal/admin/vouchers/${voucherId}/revoke`),
    createEntitlementGrant: (orgId: string, data: AdminCreateEntitlementGrantInput) =>
      post<{ grant: AdminEntitlementGrant }>(`/api/internal/admin/orgs/${orgId}/entitlement-grants`, data),
    revokeEntitlementGrant: (grantId: string) =>
      post<{ grant: AdminEntitlementGrant }>(`/api/internal/admin/entitlement-grants/${grantId}/revoke`),
  },

  auth: {
    me: () => get<AuthMe>('/api/v1/auth/me'),
    providers: () => get<AuthProviders>('/api/v1/auth/providers'),
    setActiveOrg: (orgId: string) =>
      post<{ success: boolean; orgId: string }>('/api/v1/auth/set-active-org', { orgId }),
    createOrg: (data: { name: string; slug: string }) =>
      post<{ org: OrgFull; activeOrgId: string }>('/api/v1/auth/create-org', data),
  },

  // ── Orgs ─────────────────────────────────────────────────────────────

  orgs: {
    workspaceOverview: () => get<{ summaries: Record<string, DashboardWorkspaceSummary> }>('/api/v1/organizations/workspace-overview', { cache: 'no-store' }),
    get: (id: string) => get<{ org: OrgFull }>(`/api/v1/orgs/${id}`),
    update: (id: string, data: { name?: string; slug?: string }) =>
      patch<{ org: OrgFull }>(`/api/v1/orgs/${id}`, data),
  },

  // ── Workspaces ──────────────────────────────────────────────────────

  workspaces: {
    list: (options?: RequestInit) => listAllWorkspacePages(offset => get<{ workspaces: Workspace[]; total: number }>(offset ? `/api/v1/workspaces?limit=100&offset=${offset}` : '/api/v1/workspaces', options)),
    get: (id: string) => get<{ workspace: Workspace }>(`/api/v1/workspaces/${id}`),
    create: (data: { name: string; slug?: string }) =>
      post<{ workspace: Workspace }>('/api/v1/workspaces', data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/workspaces/${id}`),
  },

  // ── Connections ──────────────────────────────────────────────────────

  connections: {
    list: () => get<{ connections: Connection[]; total: number }>('/api/v1/connections'),
    get: (id: string, options?: RequestInit) => get<{ connection: Connection }>(`/api/v1/connections?id=${encodeURIComponent(id)}`, options),
    create: (data: {
      type: string
      externalId: string
      displayName: string
      integrationName: string
      authMethodKey?: string
      workspaceId?: string
      userId?: string
      scope?: string
      secretText?: string
      username?: string
      password?: string
      props?: Record<string, unknown>
      oauthAppId?: string
      accessToken?: string
      refreshToken?: string
      tokenType?: string
      expiresIn?: number
      scope_oauth?: string
      data?: Record<string, unknown>
    }) => post<{ connection: Connection }>('/api/v1/connections', data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/connections/${id}`),
    resolve: (data: {
      integrationName: string
      authMethodKey?: string
      externalId?: string
      workspaceId: string
      userId?: string
    }) => post<{ connection: Connection }>('/api/v1/connections/resolve', data),
  },

  // ── OAuth Apps ───────────────────────────────────────────────────────

  oauthApps: {
    list: () => get<{ apps: OAuthApp[]; customOAuthApps?: CustomOAuthAppsQuota }>('/api/v1/oauth-apps'),
    create: (data: {
      integrationName: string
      displayName?: string
      clientId: string
      clientSecret: string
      authUrl?: string
      tokenUrl?: string
      scope?: string
      extraParams?: Record<string, string>
    }) => post<{ app: OAuthApp }>('/api/v1/oauth-apps', data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/oauth-apps/${id}`),
  },

  // ── Connect (Hosted Connection Flow) ─────────────────────────────────

  connect: {
    createToken: (data: {
      integrationName: string
      workspaceIntegrationId?: string
      authMethodKey?: string
      connectionName: string
      externalId: string
      endUserId?: string
      workspaceId: string
      scope?: 'ORGANIZATION' | 'WORKSPACE' | 'USER'
      oauthAppMode?: 'weavz_managed' | 'custom'
      oauthAppId?: string
      successRedirectUri?: string
      errorRedirectUri?: string
    }) => post<{ token: string; connectUrl: string; expiresAt: string }>(
      '/api/v1/connect/token', data,
    ),
    availableOAuthApps: (integrationName: string) =>
      get<{
        apps: Array<{ id: string; label: string; isPlatform: boolean; clientId: string; isDefault?: boolean }>
        tenantOAuthAppsAllowed?: boolean
        platformOAuthAvailable?: boolean
        requiresCustomOAuthApp?: boolean
        upgradeRequired?: boolean
        plan?: string
        limit?: number | null
        tenantAppCount?: number
        platformAppCount?: number
        setupPath?: string
        requiredPlan?: string
      }>(
        `/api/v1/oauth-apps/available/${integrationName}`,
      ),
    getSession: (sessionId: string) =>
      get<{ session: { id: string; integrationName: string; connectionName: string; externalId: string; status: string; connectionId: string | null; error: string | null; expiresAt: string; createdAt: string } }>(
        `/api/v1/connect/session/${sessionId}`,
      ),
    pollSession: (token: string) =>
      post<{ status: string; connectionId: string | null; integrationName: string; externalId: string; error: string | null }>(
        '/api/v1/connect/session/poll', { token },
      ),
    init: (token: string) =>
      post<{ session: { id: string; integrationName: string; connectionName: string; externalId: string }; integration: { displayName: string; logoUrl: string | null; authMethodKey: string; authType: string; authDescription: string | null; props: Record<string, IntegrationProperty> | null }; authorizationUrl?: string }>(
        '/api/v1/connect/init', { token },
      ),
  },

  // ── OAuth (token refresh only) ──────────────────────────────────────

  oauth: {
    refresh: (externalId: string) =>
      post<{ connection: Connection; refreshed: boolean }>('/api/v1/oauth/refresh', { externalId }),
  },

  // ── Webhook Secrets ──────────────────────────────────────────────────

  webhookSecrets: {
    list: () => get<{ secrets: WebhookSecret[] }>('/api/v1/webhook-secrets'),
    create: (data: { integrationName: string; secret: string }) =>
      post<{ success: boolean; integrationName: string; webhookUrl: string }>(
        '/api/v1/webhook-secrets', data,
      ),
    delete: (integrationName: string) =>
      del<{ deleted: boolean; integrationName: string }>(
        `/api/v1/webhook-secrets/${integrationName}?integrationName=${encodeURIComponent(integrationName)}`,
      ),
  },

  // ── Triggers ─────────────────────────────────────────────────────────

  triggers: {
    list: (params?: { workspaceId?: string }) => {
      const qs = new URLSearchParams()
      if (params?.workspaceId) qs.set('workspaceId', params.workspaceId)
      const query = qs.toString()
      return get<{ triggers: TriggerSource[]; total: number }>(
        `/api/v1/triggers${query ? `?${query}` : ''}`,
      )
    },
    enable: (data: {
      integrationName: string
      triggerName: string
      callbackUrl: string
      callbackHeaders?: Record<string, string>
      callbackMetadata?: Record<string, unknown>
      connectionExternalId?: string
      workspaceId: string
      workspaceIntegrationId?: string
      integrationAlias?: string
      endUserId?: string
      simulate?: boolean
      input?: Record<string, unknown>
      partialIds?: string[]
    }) => post<{ triggerSource: TriggerSource }>('/api/v1/triggers/enable', data),
    disable: (triggerSourceId: string) =>
      post<{ disabled: boolean; triggerSourceId: string }>('/api/v1/triggers/disable', { triggerSourceId }),
    test: (data: { integrationName: string; triggerName: string }) =>
      post<{ sampleData: unknown; message?: string }>('/api/v1/triggers/test', data),
  },

  // ── API Keys ─────────────────────────────────────────────────────────

  apiKeys: {
    list: () => get<{ apiKeys: ApiKey[]; total: number }>('/api/v1/api-keys'),
    create: (data: {
      name: string
      expiresAt?: string
      permissions?: ApiKeyPermissions
    }) => post<{ apiKey: ApiKey; plainKey: string }>('/api/v1/api-keys', data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/api-keys/${id}`),
  },

  // ── Members ──────────────────────────────────────────────────────────

  members: {
    list: () => get<{ members: Member[]; total: number }>('/api/v1/members'),
    create: (data: { userId: string; role?: string }) =>
      post<{ member: Member }>('/api/v1/members', data),
    invite: (data: { email: string; role?: string; organizationId?: string }) =>
      post<{ invitation: Invitation; acceptUrl: string }>('/api/v1/members/invite', data),
    invitations: () =>
      get<{ invitations: Invitation[]; total: number }>('/api/v1/members/invitations'),
    resendInvitation: (id: string) =>
      post<{ invitation: Invitation; acceptUrl: string }>(`/api/v1/members/invitations/${id}/resend`, {}),
    revokeInvitation: (id: string) =>
      del<{ deleted: boolean; id: string }>(`/api/v1/members/invitations/${id}`),
    update: (id: string, data: { role: string }) =>
      patch<{ member: Member }>(`/api/v1/members/${id}`, data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/members/${id}`),
  },

  // ── Workspace Integrations ──────────────────────────────────────────

  workspaceIntegrations: {
    list: (workspaceId: string, options?: RequestInit) =>
      get<{ integrations: WorkspaceIntegration[]; total: number }>(`/api/v1/workspaces/${workspaceId}/integrations`, options),
    add: (workspaceId: string, data: {
      integrationName: string
      alias?: string
      authMethodKey?: string
      oauthAppMode?: 'weavz_managed' | 'custom'
      oauthAppId?: string
      connectionStrategy?: 'fixed' | 'per_user' | 'per_user_with_fallback'
      connectionId?: string
      displayName?: string
      enabledActions?: string[]
      settings?: WorkspaceIntegrationSettings
      sortOrder?: number
    }) => post<{ integration: WorkspaceIntegration; fallbackMissing?: boolean }>(`/api/v1/workspaces/${workspaceId}/integrations`, data),
    update: (workspaceId: string, id: string, data: {
      alias?: string
      authMethodKey?: string
      oauthAppMode?: 'weavz_managed' | 'custom' | null
      oauthAppId?: string | null
      connectionStrategy?: 'fixed' | 'per_user' | 'per_user_with_fallback'
      connectionId?: string | null
      displayName?: string | null
      enabledActions?: string[] | null
      settings?: WorkspaceIntegrationSettings | null
      sortOrder?: number
    }) => patch<{ integration: WorkspaceIntegration }>(`/api/v1/workspaces/${workspaceId}/integrations/${id}`, data),
    remove: (workspaceId: string, id: string) =>
      del<{ deleted: boolean; id: string }>(`/api/v1/workspaces/${workspaceId}/integrations/${id}`),
  },

  // ── Setup Templates ─────────────────────────────────────────────────

  setupTemplates: {
    list: () => get<{ templates: SetupTemplate[]; total: number }>('/api/v1/setup/templates'),
    apply: (templateId: string, data: {
      workspaceName?: string
      workspaceSlug?: string
      createMcpServer?: boolean
      mcpServerName?: string
      endUserAccess?: 'restricted' | 'open'
      mcpAppEnabled?: boolean
      attachCreatorEndUser?: boolean
      createApprovalPolicies?: boolean
    }) => post<AppliedSetupTemplate>(`/api/v1/setup/templates/${templateId}/apply`, data),
  },

  // ── Actions ──────────────────────────────────────────────────────────

  actions: {
    execute: (data: {
      integrationName: string
      actionName: string
      input?: Record<string, unknown>
      connectionExternalId?: string
      workspaceId: string
      workspaceIntegrationId?: string
      endUserId?: string
      integrationAlias?: string
      partialIds?: string[]
    }, options?: RequestInit) => post<unknown>('/api/v1/actions/execute', data, options),
  },

  // ── MCP Servers ──────────────────────────────────────────────────────

  mcpServers: {
    list: () => get<{ servers: McpServer[]; total: number }>('/api/v1/mcp/servers'),
    get: (id: string, options?: RequestInit) =>
      get<{ server: McpServer; tools: McpServerTool[] }>(`/api/v1/mcp/servers/${id}`, options),
    create: (data: {
      name: string
      description?: string
      workspaceId: string
      mode?: 'TOOLS' | 'CODE'
      settings?: McpServerSettings
      authMode?: 'oauth' | 'bearer' | 'oauth_and_bearer'
      endUserAccess?: 'restricted' | 'open'
      createdBy?: string
      endUserId?: string
    }) => post<{ server: McpServer; bearerToken?: string; mcpEndpoint: string }>(
      '/api/v1/mcp/servers', data,
    ),
    update: (id: string, data: { name?: string; description?: string; mode?: 'TOOLS' | 'CODE'; settings?: McpServerSettings; authMode?: 'oauth' | 'bearer' | 'oauth_and_bearer'; endUserAccess?: 'restricted' | 'open'; allowWorkspaceMembers?: boolean; endUserId?: string | null }) =>
      patch<{ server: McpServer; bearerToken?: string }>(`/api/v1/mcp/servers/${id}`, data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/mcp/servers/${id}`),
    regenerateToken: (id: string) =>
      post<{ bearerToken: string; mcpEndpoint: string }>(
        `/api/v1/mcp/servers/${id}/regenerate-token`,
      ),
    createOAuthToken: (id: string, data: { endUserId: string; scopes?: string[]; expiresIn?: number }) =>
      post<{ accessToken: string; token: { id: string; tokenPrefix: string; scopes: string[]; endUserId: string; expiresAt: string; createdAt: string }; mcpEndpoint: string }>(
        `/api/v1/mcp/servers/${id}/oauth-tokens`, data,
      ),
    createAccessToken: (id: string, data: { endUserId: string; scopes?: string[]; expiresIn?: number }) =>
      post<{ accessToken: string; bearerToken: string; token: { id: string; tokenPrefix: string; scopes: string[]; endUserId: string; authMethod: 'bearer'; tokenType: 'mcp_bearer'; expiresAt: string; createdAt: string }; mcpEndpoint: string }>(
        `/api/v1/mcp/servers/${id}/access-tokens`, data,
      ),
    addTool: (serverId: string, data: {
      integrationName: string
      actionName: string
      integrationAlias?: string
      toolType?: string
      connectionId?: string
      displayName?: string
      description?: string
      inputDefaults?: Record<string, unknown>
      partialIds?: string[]
      sortOrder?: number
    }) => post<{ tool: McpServerTool }>(`/api/v1/mcp/servers/${serverId}/tools`, data),
    updateTool: (serverId: string, toolId: string, data: {
      displayName?: string
      description?: string
      inputDefaults?: Record<string, unknown>
      connectionId?: string
      integrationAlias?: string
      partialIds?: string[]
      sortOrder?: number
    }) => patch<{ tool: McpServerTool }>(
      `/api/v1/mcp/servers/${serverId}/tools/${toolId}`, data,
    ),
    deleteTool: (serverId: string, toolId: string) =>
      del<{ deleted: boolean; id: string }>(`/api/v1/mcp/servers/${serverId}/tools/${toolId}`),
    executeCode: (serverId: string, data: (({ code: string } | { approvalId: string }) & { waitForApprovalSeconds?: number }), options?: RequestInit) =>
      post<{ content: Array<{ type: string; text: string }>; isError?: boolean }>(
        `/api/v1/mcp/servers/${serverId}/execute-code`, data, options,
      ),
    getDeclarations: (serverId: string, alias: string) =>
      get<{ declarations: string }>(
        `/api/v1/mcp/servers/${serverId}/declarations/${alias}`,
      ),
    protocol: (serverId: string, body: unknown, options?: RequestInit) =>
      post<unknown>(`/api/v1/mcp/servers/${serverId}/protocol`, body, options),
  },

  // ── Integrations (public) ──────────────────────────────────────────────

  integrations: {
    summaries: (options?: RequestInit) =>
      get<{ integrations: IntegrationSummary[]; total: number; registered: string[] }>('/api/v1/integrations?summary=true', options),
    list: () =>
      get<{ integrations: Integration[]; total: number; registered: string[] }>('/api/v1/integrations'),
    get: (name: string, options?: RequestInit) => get<{ integration: Integration }>(`/api/v1/integrations?name=${encodeURIComponent(name)}`, options),
    oauthStatus: () => get<{ configured: string[] }>('/api/v1/integrations/oauth-status'),
    getPropertyOptions: (data: {
      integrationName: string
      actionName?: string
      triggerName?: string
      propertyName: string
      connectionExternalId?: string
      workspaceId?: string
      workspaceIntegrationId?: string
      integrationAlias?: string
      endUserId?: string
      input?: Record<string, unknown>
      partialIds?: string[]
      searchValue?: string
    }) => post<DropdownState>(
      `/api/v1/integrations/${data.integrationName}/properties/options`, data,
    ),
    resolveProperty: (data: {
      integrationName: string
      actionName?: string
      triggerName?: string
      propertyName: string
      connectionExternalId?: string
      workspaceId?: string
      workspaceIntegrationId?: string
      integrationAlias?: string
      endUserId?: string
      input?: Record<string, unknown>
      partialIds?: string[]
    }) => post<{ properties: Record<string, IntegrationProperty> }>(
      `/api/v1/integrations/${data.integrationName}/properties/resolve`, data,
    ),
  },

  // ── Activity ─────────────────────────────────────────────────────────

  activity: {
    list: (params?: {
      limit?: number
      offset?: number
      eventId?: string
      requestId?: string
      type?: string
      integrationName?: string
      since?: string
    }) => {
      const qs = new URLSearchParams()
      if (params?.eventId) qs.set('eventId', params.eventId)
      if (params?.requestId) qs.set('requestId', params.requestId)
      if (params?.limit) qs.set('limit', String(params.limit))
      if (params?.offset) qs.set('offset', String(params.offset))
      if (params?.type) qs.set('type', params.type)
      if (params?.integrationName) qs.set('integrationName', params.integrationName)
      if (params?.since) qs.set('since', params.since)
      const query = qs.toString()
      return get<{ events: ActivityEvent[]; total: number }>(
        `/api/v1/activity${query ? `?${query}` : ''}`,
      )
    },
  },

  // ── Human Gates / Approvals ─────────────────────────────────────────

  approvalPolicies: {
    list: (params?: { workspaceId?: string }, options?: RequestInit) => {
      const qs = new URLSearchParams()
      if (params?.workspaceId && params.workspaceId !== 'all') qs.set('workspaceId', params.workspaceId)
      const query = qs.toString()
      return get<{ policies: ApprovalPolicy[]; total: number }>(
        `/api/v1/approval-policies${query ? `?${query}` : ''}`, options,
      )
    },
    get: (id: string) => get<{ policy: ApprovalPolicy }>(`/api/v1/approval-policies/${id}`),
    create: (data: ApprovalPolicyInput) =>
      post<{ policy: ApprovalPolicy }>('/api/v1/approval-policies', data),
    update: (id: string, data: Omit<Partial<ApprovalPolicyInput>, 'workspaceId'> & { workspaceId?: string | null }) =>
      patch<{ policy: ApprovalPolicy }>(`/api/v1/approval-policies/${id}`, data),
    delete: (id: string) =>
      del<{ deleted: boolean; id: string }>(`/api/v1/approval-policies/${id}`),
    test: (data: {
      policy: ApprovalPolicyInput
      context: {
        workspaceId?: string
        endUserId?: string | null
        source?: ApprovalSource
        mcpServerId?: string | null
        workspaceIntegrationId?: string | null
        integrationName: string
        integrationAlias?: string | null
        actionName: string
        connectionStrategy?: 'fixed' | 'per_user' | 'per_user_with_fallback' | null
        connectionScopeSummary?: string | null
        partialIds?: string[]
        enforcedKeys?: string[]
        input?: unknown
        idempotencyKey?: string | null
        actionCategories?: string[]
      }
    }) => post<{ decision: 'allow' | ApprovalPolicyDecision; matched: boolean; reasons: string[] }>(
      '/api/v1/approval-policies/test',
      data,
    ),
  },

  approvals: {
    list: (params?: {
      workspaceId?: string
      status?: ApprovalRequestStatus | 'history'
      source?: ApprovalSource
      integrationName?: string
      actionName?: string
      limit?: number
      cursor?: string
    }) => {
      const qs = new URLSearchParams()
      if (params?.workspaceId && params.workspaceId !== 'all') qs.set('workspaceId', params.workspaceId)
      if (params?.status) qs.set('status', params.status)
      if (params?.source) qs.set('source', params.source)
      if (params?.integrationName) qs.set('integrationName', params.integrationName)
      if (params?.actionName) qs.set('actionName', params.actionName)
      if (params?.limit) qs.set('limit', String(params.limit))
      if (params?.cursor) qs.set('cursor', params.cursor)
      const query = qs.toString()
      return get<{ approvals: ApprovalRequest[]; total: number; nextCursor: string | null }>(
        `/api/v1/approvals${query ? `?${query}` : ''}`,
      )
    },
    get: (id: string) => get<{ approval: ApprovalRequest }>(`/api/v1/approvals/${id}`),
    approve: (id: string, data?: { reason?: string; metadata?: Record<string, unknown> }) =>
      post<ApprovalDecisionResult>(`/api/v1/approvals/${id}/approve`, data ?? {}),
    reject: (id: string, data?: { reason?: string; metadata?: Record<string, unknown> }) =>
      post<ApprovalDecisionResult>(`/api/v1/approvals/${id}/reject`, data ?? {}),
    cancel: (id: string, data?: { reason?: string; metadata?: Record<string, unknown> }) =>
      post<ApprovalDecisionResult>(`/api/v1/approvals/${id}/cancel`, data ?? {}),
  },

  // ── Billing ──────────────────────────────────────────────────────────

  billing: {
    plans: () => get<{ plans: BillingPlanDetails[] }>('/api/v1/billing/plans'),
    plan: () => get<BillingPlanResponse>('/api/v1/billing/plan'),
    usage: () => get<BillingUsageResponse>('/api/v1/billing/usage'),
    redeemVoucher: (code: string) =>
      post<BillingVoucherRedeemResponse>('/api/v1/billing/vouchers/redeem', { code }),
    startTrial: (plan: 'pro' | 'team') =>
      post<BillingTrialStartResponse>('/api/v1/billing/trials/start', { plan }),
    addons: () => get<{
      addons: ActionAddon[]
      sandboxAddons: ActionAddon[]
      storageAddons: ActionAddon[]
      kvAddons: ActionAddon[]
      capacityPolicy?: 'prepaid_addons_no_surprise_overages'
    }>('/api/v1/billing/addons'),
    purchaseAddon: (addonId: string, quantity?: number) =>
      post<{ success: boolean; addon: { id: string; name: string; amount: number }; message: string; warning?: string }>(
        '/api/v1/billing/addons/purchase',
        { addonId, quantity: quantity ?? 1 },
      ),
    setSpendCap: (maxCents: number | null) =>
      patch<{ success: boolean; spendCapCents: number | null }>('/api/v1/billing/spend-cap', { maxCents }),
    cancelSubscription: (params?: { reason?: string }) =>
      post<{ success: boolean; cancelAtPeriodEnd: boolean; cancelAt: number; periodEnd: number }>(
        '/api/v1/billing/subscription/cancel',
        params || {},
      ),
    reactivateSubscription: () =>
      post<{ success: boolean }>('/api/v1/billing/subscription/reactivate'),
    activeAddons: () =>
      get<{ addons: Array<{
        id: string
        addonId: string
        addonName: string
        category: string
        quantity: number
        price: number
        amount: number
        createdAt: string
        canceledAt: string | null
        periodEnd: string | null
      }> }>('/api/v1/billing/addons/active'),
    cancelAddon: (addonSubscriptionId: string) =>
      del<{ success: boolean }>(`/api/v1/billing/addons/${addonSubscriptionId}`),
    reactivateAddon: (addonSubscriptionId: string) =>
      post<{ success: boolean }>(`/api/v1/billing/addons/${addonSubscriptionId}/reactivate`),
    suspendedResources: () =>
      get<{ total: number; workspaces: number; connections: number; mcpServers: number }>('/api/v1/billing/suspended'),
  },

  // ── Partials ─────────────────────────────────────────────────────────

  partials: {
    list: (params: {
      workspaceId: string
      integrationName?: string
      workspaceIntegrationId?: string
      integrationAlias?: string
      actionName?: string
      triggerName?: string
    }, options?: RequestInit) => {
      const qs = new URLSearchParams({ workspaceId: params.workspaceId })
      if (params.integrationName) qs.set('integrationName', params.integrationName)
      if (params.workspaceIntegrationId) qs.set('workspaceIntegrationId', params.workspaceIntegrationId)
      if (params.integrationAlias) qs.set('integrationAlias', params.integrationAlias)
      if (params.actionName) qs.set('actionName', params.actionName)
      if (params.triggerName) qs.set('triggerName', params.triggerName)
      return get<{ partials: InputPartial[]; total: number }>(`/api/v1/partials?${qs}`, options)
    },
    get: (id: string, options?: RequestInit) => get<{ partial: InputPartial }>(`/api/v1/partials/${id}`, options),
    create: (data: {
      workspaceId: string
      integrationName: string
      workspaceIntegrationId?: string | null
      integrationAlias?: string | null
      actionName?: string
      triggerName?: string
      name: string
      description?: string
      values?: Record<string, unknown>
      enforcedKeys?: string[]
      isDefault?: boolean
    }) => post<{ partial: InputPartial }>('/api/v1/partials', data),
    update: (id: string, data: {
      name?: string
      description?: string | null
      values?: Record<string, unknown>
      enforcedKeys?: string[]
      isDefault?: boolean
    }) => patch<{ partial: InputPartial }>(`/api/v1/partials/${id}`, data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/partials/${id}`),
    setDefault: (id: string, isDefault: boolean) =>
      post<{ partial: InputPartial }>(`/api/v1/partials/${id}/set-default`, { isDefault }),
  },

  // ── End Users ──────────────────────────────────────────────────────────

  endUsers: {
    list: (workspaceId: string, params?: { search?: string; limit?: number; offset?: number }) => {
      const query = new URLSearchParams({ workspaceId })
      if (params?.search) query.set('search', params.search)
      if (params?.limit !== undefined) query.set('limit', String(params.limit))
      if (params?.offset !== undefined) query.set('offset', String(params.offset))
      return get<{ endUsers: EndUser[]; total: number }>(`/api/v1/end-users?${query}`)
    },
    get: (id: string, options?: RequestInit) => get<{ endUser: EndUser; connections: Connection[] }>(`/api/v1/end-users/${id}`, options),
    create: (data: {
      workspaceId: string
      externalId: string
      displayName?: string
      email?: string
      metadata?: Record<string, unknown>
    }) => post<{ endUser: EndUser }>('/api/v1/end-users', data),
    update: (id: string, data: {
      displayName?: string | null
      email?: string | null
      metadata?: Record<string, unknown> | null
    }) => patch<{ endUser: EndUser }>(`/api/v1/end-users/${id}`, data),
    delete: (id: string) => del<{ deleted: boolean; id: string }>(`/api/v1/end-users/${id}`),
    createConnectToken: (id: string, data?: {
      integrationName?: string
      workspaceIntegrationId?: string
      expiresIn?: number
    }) => post<{ token: string; connectUrl: string; expiresAt: string }>(
      `/api/v1/end-users/${id}/connect-token`, data || {},
    ),
    invite: (id: string, data: {
      email: string
      integrationName?: string
      workspaceIntegrationId?: string
      expiresIn?: number
    }) => post<{ connectUrl: string; token: string; expiresAt: string; emailSent: boolean }>(`/api/v1/end-users/${id}/invite`, data),
  },

  // ── Files ────────────────────────────────────────────────────────────

  files: {
    getUrl: (key: string) => get<{ url: string }>(`/api/v1/files?key=${key}`),
  },

  // ── Playground helpers ───────────────────────────────────────────────

  playground: {
    transcribeAudio: (file: Blob, language?: string) => {
      const form = new FormData()
      const name = file instanceof File ? file.name : voiceFileName(file.type)
      form.set('file', file, name)
      if (language) form.set('language', language)
      return postForm<{
        text: string
        provider: string
        model: string
        usage?: unknown
      }>('/api/v1/playground/transcribe', form)
    },
  },
}

function voiceFileName(type: string): string {
  const mime = type.split(';', 1)[0].toLowerCase()
  if (mime.includes('mp4')) return 'voice.mp4'
  if (mime.includes('ogg') || mime.includes('opus')) return 'voice.ogg'
  if (mime.includes('wav')) return 'voice.wav'
  if (mime.includes('mpeg')) return 'voice.mp3'
  if (mime.includes('flac')) return 'voice.flac'
  return 'voice.webm'
}
