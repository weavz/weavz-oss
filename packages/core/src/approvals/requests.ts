import type { Database } from '../db/client'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { approvalRequests } from '../db/schema'
import { generateSecureToken, hashString } from '../crypto'
import { createApprovalInputHash } from './hash'
import { createApprovalInputPreview } from './preview'
import type {
  ApprovalAccessMode,
  ApprovalApproverSpec,
  ApprovalExecutionContext,
  ApprovalInputPreview,
  ApprovalPolicyEvaluationInput,
  ApprovalRequestStatus,
} from './types'

export type ApprovalRequestInsert = typeof approvalRequests.$inferInsert
export type ApprovalRequest = typeof approvalRequests.$inferSelect

export function generateApprovalRequestId(): string {
  return `apr_${crypto.randomUUID().replace(/-/g, '')}`
}

export function approvalUrlForRequest(baseUrl: string | undefined, approvalRequestId: string): string | undefined {
  if (!baseUrl) return undefined
  return new URL(`/approvals/${approvalRequestId}`, baseUrl).toString()
}

export function generateApprovalLinkToken(): string {
  return `apr_link_${generateSecureToken(32)}`
}

const STABLE_APPROVAL_LINK_PREFIX = 'apr_link_v1_'

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}

async function signApprovalLinkPayload(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

export function normalizeApprovalAccessMode(value: unknown): ApprovalAccessMode {
  return value === 'dashboard_only' || value === 'hosted_link_only' || value === 'dashboard_and_hosted_link'
    ? value
    : 'dashboard_and_hosted_link'
}

export function approvalAccessModeAllowsDashboard(value: unknown): boolean {
  return normalizeApprovalAccessMode(value) !== 'hosted_link_only'
}

export function approvalAccessModeAllowsHostedLinks(value: unknown): boolean {
  return normalizeApprovalAccessMode(value) !== 'dashboard_only'
}

export async function generateStableApprovalLinkToken(
  secret: string,
  approvalRequestId: string,
  expiresAt: Date,
): Promise<string> {
  const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000)
  const payload = `${approvalRequestId}.${expiresAtSeconds}`
  const signature = await signApprovalLinkPayload(secret, payload)
  return `${STABLE_APPROVAL_LINK_PREFIX}${payload}.${signature}`
}

export async function verifyStableApprovalLinkToken(
  secret: string,
  token: string,
  approvalRequestId: string,
  expiresAt: Date,
  now: Date = new Date(),
): Promise<boolean> {
  if (!token.startsWith(STABLE_APPROVAL_LINK_PREFIX)) return false
  const body = token.slice(STABLE_APPROVAL_LINK_PREFIX.length)
  const [tokenRequestId, tokenExpiresAt, signature, ...extra] = body.split('.')
  if (extra.length > 0 || !tokenRequestId || !tokenExpiresAt || !signature) return false
  if (tokenRequestId !== approvalRequestId) return false
  const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000)
  const tokenExpiresAtSeconds = Number(tokenExpiresAt)
  if (!Number.isInteger(tokenExpiresAtSeconds) || tokenExpiresAtSeconds !== expiresAtSeconds) return false
  if (expiresAtSeconds * 1000 <= now.getTime()) return false

  const expected = await signApprovalLinkPayload(secret, `${tokenRequestId}.${tokenExpiresAt}`)
  return safeEqual(expected, signature)
}

export function isStableApprovalLinkToken(token: string): boolean {
  return token.startsWith(STABLE_APPROVAL_LINK_PREFIX)
}

export async function hashApprovalLinkToken(token: string): Promise<string> {
  return hashString(token)
}

export function hostedApprovalUrlForRequest(
  baseUrl: string | undefined,
  approvalRequestId: string,
  approvalLinkToken: string | undefined,
): string | undefined {
  if (!baseUrl || !approvalLinkToken) return undefined
  const url = new URL(`/approve/${approvalRequestId}`, baseUrl)
  url.searchParams.set('token', approvalLinkToken)
  return url.toString()
}

export function approvalSpecHasWebhookApprover(approvers: unknown): boolean {
  return Array.isArray(approvers)
    && approvers.some((approver): approver is ApprovalApproverSpec => {
      return typeof approver === 'object'
        && approver !== null
        && (approver as ApprovalApproverSpec).type === 'webhook'
        && typeof (approver as ApprovalApproverSpec).webhookUrl === 'string'
    })
}

export async function buildApprovalRequestInsert(
  context: ApprovalExecutionContext,
  policy: ApprovalPolicyEvaluationInput,
  options: {
    now?: Date
    approvalBaseUrl?: string
    approvalLinkToken?: string
    approvalTokenExpiresAt?: Date
    inputHash?: string
    preview?: ApprovalInputPreview
    status?: ApprovalRequestStatus
    riskReasons?: string[]
    hostedApprovalEnabled?: boolean
    policyId?: string | null
  } = {},
): Promise<ApprovalRequestInsert> {
  const id = generateApprovalRequestId()
  const now = options.now || new Date()
  const timeoutSeconds = policy.timeoutSeconds ?? 3600
  const inputHash = options.inputHash || await createApprovalInputHash(context)
  const preview = options.preview || createApprovalInputPreview(context.input, {
    enforcedKeys: context.enforcedKeys,
  })
  const expiresAt = new Date(now.getTime() + timeoutSeconds * 1000)
  const approvalAccessMode = normalizeApprovalAccessMode(policy.approvalAccessMode)
  const hostedApprovalEnabled = approvalAccessModeAllowsHostedLinks(approvalAccessMode)
    && (options.hostedApprovalEnabled || !!options.approvalLinkToken)

  return {
    id,
    policyId: options.policyId !== undefined ? options.policyId : policy.id,
    orgId: context.orgId,
    workspaceId: context.workspaceId || null,
    endUserId: context.endUserId || null,
    source: context.source,
    status: options.status || 'pending',
    mcpServerId: context.mcpServerId || null,
    mcpMode: context.mcpMode || null,
    mcpAuthMode: context.mcpAuthMode || null,
    workspaceIntegrationId: context.workspaceIntegrationId || null,
    integrationName: context.integrationName,
    integrationAlias: context.integrationAlias || null,
    actionName: context.actionName,
    connectionStrategy: context.connectionStrategy || null,
    connectionScopeSummary: context.connectionScopeSummary || null,
    partialIds: context.partialIds || [],
    enforcedKeys: context.enforcedKeys || [],
    inputHash,
    inputPreview: preview.value,
    redactedPaths: preview.redactedPaths,
    riskReasons: options.riskReasons || [],
    approverSpec: Array.isArray(policy.approvers) ? policy.approvers : [],
    defaultOnTimeout: policy.defaultOnTimeout === 'expire' ? 'expire' : 'reject',
    approvalAccessMode,
    approvalUrl: approvalAccessModeAllowsDashboard(approvalAccessMode)
      ? approvalUrlForRequest(options.approvalBaseUrl, id)
      : null,
    approvalTokenHash: hostedApprovalEnabled && options.approvalLinkToken
      ? await hashApprovalLinkToken(options.approvalLinkToken)
      : null,
    approvalTokenExpiresAt: hostedApprovalEnabled
      ? options.approvalTokenExpiresAt || expiresAt
      : null,
    externalCorrelationId: context.externalCorrelationId || null,
    idempotencyKey: context.idempotencyKey || null,
    requestedByType: context.requestedByType || null,
    requestedById: context.requestedById || null,
    expiresAt,
  }
}

export async function createApprovalRequest(
  db: Database,
  context: ApprovalExecutionContext,
  policy: ApprovalPolicyEvaluationInput,
  options: {
    now?: Date
    approvalBaseUrl?: string
    approvalLinkToken?: string
    approvalTokenExpiresAt?: Date
    inputHash?: string
    preview?: ApprovalInputPreview
    riskReasons?: string[]
    hostedApprovalEnabled?: boolean
    policyId?: string | null
  } = {},
): Promise<ApprovalRequest> {
  const insert = await buildApprovalRequestInsert(context, policy, options)
  const [created] = await db.insert(approvalRequests).values(insert).returning()
  return created
}

export async function findPendingApprovalRequest(
  db: Database,
  context: ApprovalExecutionContext,
  options: { now?: Date; inputHash?: string } = {},
): Promise<ApprovalRequest | null> {
  const inputHash = options.inputHash || await createApprovalInputHash(context)
  const now = options.now || new Date()
  const conditions = [
    eq(approvalRequests.orgId, context.orgId),
    eq(approvalRequests.source, context.source),
    eq(approvalRequests.status, 'pending'),
    eq(approvalRequests.integrationName, context.integrationName),
    eq(approvalRequests.actionName, context.actionName),
    eq(approvalRequests.inputHash, inputHash),
    gt(approvalRequests.expiresAt, now),
  ]

  if (context.workspaceId) conditions.push(eq(approvalRequests.workspaceId, context.workspaceId))
  else conditions.push(isNull(approvalRequests.workspaceId))

  if (context.endUserId) conditions.push(eq(approvalRequests.endUserId, context.endUserId))
  else conditions.push(isNull(approvalRequests.endUserId))

  if (context.mcpServerId) conditions.push(eq(approvalRequests.mcpServerId, context.mcpServerId))
  else conditions.push(isNull(approvalRequests.mcpServerId))

  if (context.workspaceIntegrationId) conditions.push(eq(approvalRequests.workspaceIntegrationId, context.workspaceIntegrationId))
  else conditions.push(isNull(approvalRequests.workspaceIntegrationId))

  if (context.integrationAlias) conditions.push(eq(approvalRequests.integrationAlias, context.integrationAlias))
  else conditions.push(isNull(approvalRequests.integrationAlias))

  if (context.idempotencyKey) conditions.push(eq(approvalRequests.idempotencyKey, context.idempotencyKey))
  else conditions.push(isNull(approvalRequests.idempotencyKey))

  const [request] = await db
    .select()
    .from(approvalRequests)
    .where(and(...conditions))
    .limit(1)

  return request || null
}
