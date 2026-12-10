import { OPENAI_PUBLIC_REQUESTER } from '../lib/mcp/public-profile'
import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, desc, eq, gt, inArray, lt, lte, ne, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { approvalDecisions, approvalPolicies, approvalReceipts, approvalRequests, webhookDeliveries, endUsers } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { getAllowedWorkspaceIds, requireOrgScope } from '@weavz/core/auth'
import {
  approvalDecisionInputSchema,
  approvalAccessModeAllowsHostedLinks,
  approvalAccessModeAllowsDashboard,
  approvalPolicyCreateSchema,
  approvalPolicyUpdateSchema,
  approvalRequestQuerySchema,
  buildApprovalReceiptInsert,
  evaluateApprovalPolicies,
  hashApprovalLinkToken,
  isStableApprovalLinkToken,
  verifyStableApprovalLinkToken,
} from '@weavz/core/approvals'
import { logActivity } from '@weavz/core/observability'
import { requireSessionManager } from '../lib/approvals/management'
import { expireApprovalRequest } from '../lib/approvals/expiry'
import { signalApprovalStatusChange } from '../lib/approvals/status-signal'
import { deliverApprovalLifecycleWebhooks, type ApprovalLifecycleWebhookEvent } from '../lib/approvals/webhook-delivery'
import { recordOperationSpan } from '../lib/observability/spans'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import { decodeApprovalCursor, encodeApprovalCursor } from '../lib/approvals/pagination'
import { requestActivitySource } from '../lib/activity/source'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, isUniqueViolation, requireOrg, requiredParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

type ScopedApprovalRequestResult =
  | { request: typeof approvalRequests.$inferSelect }
  | { accessError: { status: 400 | 403 | 404; message: string; code: string } }

type ScopedApprovalPolicyResult =
  | { policy: typeof approvalPolicies.$inferSelect }
  | { accessError: { status: 400 | 403 | 404; message: string; code: string } }

const approvalPolicyTestSchema = z.object({
  policy: approvalPolicyCreateSchema,
  context: z.object({
    workspaceId: z.string().uuid().optional(),
    endUserId: z.string().uuid().nullable().optional(),
    source: z.enum(['rest', 'sdk', 'mcp_tools', 'mcp_code', 'playground', 'trigger']).default('rest'),
    mcpServerId: z.string().uuid().nullable().optional(),
    workspaceIntegrationId: z.string().uuid().nullable().optional(),
    integrationName: z.string().min(1),
    integrationAlias: z.string().nullable().optional(),
    actionName: z.string().min(1),
    connectionStrategy: z.enum(['fixed', 'per_user', 'per_user_with_fallback']).nullable().optional(),
    connectionScopeSummary: z.string().nullable().optional(),
    partialIds: z.array(z.string()).default([]),
    enforcedKeys: z.array(z.string()).default([]),
    input: z.unknown().default({}),
    idempotencyKey: z.string().nullable().optional(),
    actionCategories: z.array(z.string()).optional(),
  }),
})

async function requirePolicyScope(c: AppContext, workspaceId: string | null | undefined): Promise<Response | null> {
  const orgId = c.get('orgId')
  const db = c.get('runtime').db
  if (!workspaceId) {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
    return null
  }

  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, workspaceId)
  if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  return null
}

async function loadScopedApprovalPolicy(c: AppContext, id: string): Promise<ScopedApprovalPolicyResult | null> {
  const orgId = c.get('orgId')
  const db = c.get('runtime').db
  const [policy] = await db
    .select()
    .from(approvalPolicies)
    .where(and(eq(approvalPolicies.id, id), eq(approvalPolicies.orgId, orgId)))
    .limit(1)

  if (!policy) return null

  if (!policy.workspaceId) {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) {
      return { accessError: { status: 403, message: scopeCheck.error, code: 'SCOPE_DENIED' } }
    }
    return { policy }
  }

  const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, policy.workspaceId)
  if (!accessCheck.allowed) {
    return { accessError: { status: accessCheck.status, message: accessCheck.error, code: accessCheck.code } }
  }

  return { policy }
}

async function loadScopedApprovalRequest(c: AppContext, id: string): Promise<ScopedApprovalRequestResult | null> {
  const orgId = c.get('orgId')
  const db = c.get('runtime').db
  const [request] = await db
    .select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.id, id), eq(approvalRequests.orgId, orgId)))
    .limit(1)

  if (!request) return null

  if (!request.workspaceId) {
    const scopeCheck = requireOrgScope(c.get('authContext'))
    if (!scopeCheck.allowed) {
      return { accessError: { status: 403, message: scopeCheck.error, code: 'SCOPE_DENIED' } }
    }
    return { request }
  }

  if (request.workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, c.get('authContext'), orgId, request.workspaceId)
    if (!accessCheck.allowed) {
      return {
        accessError: {
          status: accessCheck.status,
          message: accessCheck.error,
          code: accessCheck.code,
        },
      }
    }
  }

  return { request }
}

function approvalActorId(c: AppContext): string | null {
  const authContext = c.get('authContext')
  return c.get('userId') || authContext?.apiKeyId || authContext?.mcpServerId || null
}

async function approvalReviewAccess(c: AppContext, request: typeof approvalRequests.$inferSelect) {
  const authContext = c.get('authContext')
  if (request.requestedByType === OPENAI_PUBLIC_REQUESTER && authContext?.authMethod !== 'session') {
    return { canDecide: false, code: 'HUMAN_CONFIRMATION_REQUIRED', reason: 'This connector operation requires confirmation by a signed-in person.' }
  }
  if (authContext?.authMethod === 'service_key') return { canDecide: true }
  if (authContext?.authMethod === 'api_key') {
    return authContext.permissions?.approvals?.decide
      ? { canDecide: true }
      : { canDecide: false, code: 'APPROVAL_DECISION_SCOPE_REQUIRED', reason: 'This API key needs approval decision permission.' }
  }
  if (authContext?.authMethod !== 'session' || !authContext.userId) {
    return { canDecide: false, code: 'APPROVAL_DECISION_DENIED', reason: 'Sign in with a reviewer account to decide this request.' }
  }
  if (!approvalAccessModeAllowsDashboard(request.approvalAccessMode)) {
    return { canDecide: false, code: 'APPROVAL_REVIEWER_REQUIRED', reason: 'This policy uses an external approval link. Review it through that link.' }
  }
  const db = c.get('runtime').db
  if (!authContext.role) return { canDecide: false, code: 'APPROVAL_REVIEWER_REQUIRED', reason: 'You no longer belong to this organization.' }

  const approvers = Array.isArray(request.approverSpec) ? request.approverSpec : []
  // Preserve legacy policies with no reviewer specification. Explicitly
  // configured reviewer roles and identities must be checked on every decision.
  if (approvers.length === 0) return { canDecide: true }
  for (const approver of approvers) {
    if (approver.type === 'org_role' && authContext.role.split(',').some(role => approver.roles?.includes(role.trim() as 'owner' | 'admin' | 'member'))) return { canDecide: true }
    if (approver.type === 'dashboard_user' && approver.userIds?.includes(authContext.userId)) return { canDecide: true }
    if (approver.type === 'end_user' && request.endUserId) {
      const [identity] = await db.select({ id: endUsers.id }).from(endUsers).where(and(
        eq(endUsers.id, request.endUserId), eq(endUsers.orgId, request.orgId), eq(endUsers.authUserId, authContext.userId),
      )).limit(1)
      if (identity) return { canDecide: true }
    }
  }
  return { canDecide: false, code: 'APPROVAL_REVIEWER_REQUIRED', reason: 'Your account is not a reviewer for this policy. Ask a configured reviewer to decide.' }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function publicApprovalJson(request: typeof approvalRequests.$inferSelect) {
  return {
    id: request.id,
    status: request.status,
    source: request.source,
    integrationName: request.integrationName,
    integrationAlias: request.integrationAlias,
    actionName: request.actionName,
    connectionStrategy: request.connectionStrategy,
    inputPreview: request.inputPreview,
    redactedPaths: request.redactedPaths,
    riskReasons: request.riskReasons,
    expiresAt: request.expiresAt.toISOString(),
    createdAt: request.createdAt.toISOString(),
  }
}

function approvalDeliveryJson(delivery: typeof webhookDeliveries.$inferSelect) {
  return {
    id: delivery.id,
    eventType: delivery.eventType,
    callbackUrl: delivery.callbackUrl,
    attempt: delivery.attempt,
    status: delivery.status,
    httpStatus: delivery.httpStatus,
    errorMessage: delivery.errorMessage,
    createdAt: delivery.createdAt.toISOString(),
    deliveredAt: delivery.deliveredAt?.toISOString() || null,
  }
}

function approvalResponseJson(
  request: typeof approvalRequests.$inferSelect,
  deliveries?: Array<typeof webhookDeliveries.$inferSelect>,
) {
  const { approvalTokenHash: _approvalTokenHash, approvalTokenExpiresAt: _approvalTokenExpiresAt, ...safe } = request
  return {
    ...safe,
    ...(deliveries ? { webhookDeliveries: deliveries.map(approvalDeliveryJson) } : {}),
  }
}

function renderApprovalPage(
  request: typeof approvalRequests.$inferSelect | null,
  token: string,
  options: { message?: string; error?: string } = {},
): string {
  const title = request ? `${request.integrationAlias || request.integrationName}.${request.actionName}` : 'Approval unavailable'
  const status = request?.status || 'unavailable'
  const isPending = request?.status === 'pending'
  const preview = request ? JSON.stringify(request.inputPreview, null, 2) : ''
  const redacted = Array.isArray(request?.redactedPaths) && request.redactedPaths.length > 0
    ? `${request.redactedPaths.length} sensitive field${request.redactedPaths.length === 1 ? '' : 's'} redacted`
    : 'No sensitive fields detected'
  const approveAction = request ? `/approve/${encodeURIComponent(request.id)}/approve?token=${encodeURIComponent(token)}` : '#'
  const rejectAction = request ? `/approve/${encodeURIComponent(request.id)}/reject?token=${encodeURIComponent(token)}` : '#'
  const actionControls = (className: string) => request
    ? `<div class="${className}">
        <form method="post" action="${escapeHtml(rejectAction)}">
          <button class="reject" type="submit" ${isPending ? '' : 'disabled'}>Reject</button>
        </form>
        <form method="post" action="${escapeHtml(approveAction)}">
          <button class="approve" type="submit" ${isPending ? '' : 'disabled'}>Approve</button>
        </form>
      </div>`
    : ''

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} | Weavz Approval</title>
  <style>
    :root {
      color-scheme: dark light;
      --bg: #120b08;
      --panel: #1a100c;
      --panel-strong: #24150f;
      --text: #fff8f3;
      --muted: #b8aaa2;
      --line: #3b2a22;
      --accent: #e97932;
      --accent-strong: #ff8d42;
      --danger: #ef4444;
      --success: #2eb67d;
      --radius: 8px;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #fbf7f2;
        --panel: #fffaf5;
        --panel-strong: #fff3e7;
        --text: #211610;
        --muted: #6f5e55;
        --line: #ead8ca;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: var(--bg);
      color: var(--text);
      padding: 32px 16px;
    }
    main {
      width: min(760px, 100%);
      border: 1px solid var(--line);
      background: var(--panel);
      border-radius: var(--radius);
      box-shadow: 0 24px 80px rgba(0,0,0,.28);
      overflow: hidden;
    }
    header, section, footer { padding: 28px; }
    header {
      display: flex;
      gap: 16px;
      align-items: flex-start;
      justify-content: space-between;
      border-bottom: 1px solid var(--line);
      background: var(--panel-strong);
    }
    .heading {
      display: flex;
      gap: 16px;
      align-items: flex-start;
      min-width: 0;
    }
    .heading-copy { min-width: 0; }
    .mark {
      flex: 0 0 auto;
      width: 42px;
      height: 42px;
      border-radius: 8px;
      display: grid;
      place-items: center;
      background: color-mix(in srgb, var(--panel) 74%, transparent);
      border: 1px solid var(--line);
      overflow: hidden;
    }
    .mark img {
      width: 30px;
      height: 30px;
      display: block;
    }
    .mark span {
      display: none;
      width: 100%;
      height: 100%;
      place-items: center;
      color: var(--accent-strong);
      font-weight: 800;
      letter-spacing: 0;
    }
    h1 { margin: 0; font-size: clamp(22px, 3vw, 30px); letter-spacing: 0; line-height: 1.15; }
    p { margin: 8px 0 0; color: var(--muted); line-height: 1.55; }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-top: 16px;
      padding: 7px 10px;
      border-radius: 999px;
      border: 1px solid var(--line);
      color: var(--muted);
      font-size: 14px;
      text-transform: capitalize;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 18px;
    }
    .kv {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 14px;
      background: color-mix(in srgb, var(--panel-strong) 52%, transparent);
      min-width: 0;
    }
    .kv span { display: block; color: var(--muted); font-size: 12px; margin-bottom: 5px; }
    .kv strong { overflow-wrap: anywhere; }
    pre {
      margin: 18px 0 0;
      padding: 16px;
      border-radius: var(--radius);
      border: 1px solid var(--line);
      background: #080605;
      color: #f6efe9;
      overflow: auto;
      line-height: 1.5;
      font-size: 13px;
    }
    .alert {
      margin-top: 18px;
      border: 1px solid var(--line);
      border-left: 3px solid var(--accent);
      border-radius: var(--radius);
      padding: 14px 16px;
      color: var(--muted);
      background: color-mix(in srgb, var(--panel-strong) 65%, transparent);
    }
    .alert.error { border-left-color: var(--danger); }
    form { margin: 0; }
    .actions {
      display: flex;
      gap: 12px;
      justify-content: flex-end;
      align-items: center;
      flex-wrap: wrap;
    }
    .header-actions {
      flex: 0 0 auto;
      margin-top: 2px;
    }
    footer {
      border-top: 1px solid var(--line);
      background: var(--panel-strong);
    }
    button {
      min-height: 42px;
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 0 16px;
      font: inherit;
      color: var(--text);
      background: var(--panel);
      cursor: pointer;
    }
    button.approve { background: var(--accent); border-color: var(--accent); color: #160b06; font-weight: 700; }
    button.reject { color: var(--danger); }
    button:disabled { opacity: .45; cursor: not-allowed; }
    @media (max-width: 640px) {
      header, section, footer { padding: 20px; }
      header { flex-direction: column; }
      .header-actions, .actions { width: 100%; }
      .actions { flex-direction: column-reverse; }
      .actions form { width: 100%; }
      .grid { grid-template-columns: 1fr; }
      button { width: 100%; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <div class="heading">
        <div class="mark" aria-hidden="true">
          <img src="https://weavz.io/weavz-mark.svg" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='grid'">
          <span>W</span>
        </div>
        <div class="heading-copy">
          <h1>${escapeHtml(title)}</h1>
          <p>${request ? 'Review this gated action before Weavz releases it for execution.' : 'This approval link is invalid, expired, or no longer available.'}</p>
          <div class="status">${escapeHtml(status.replace(/_/g, ' '))}</div>
        </div>
      </div>
      ${actionControls('actions header-actions')}
    </header>
    <section>
      ${options.message ? `<div class="alert">${escapeHtml(options.message)}</div>` : ''}
      ${options.error ? `<div class="alert error">${escapeHtml(options.error)}</div>` : ''}
      ${request ? `
      <div class="grid">
        <div class="kv"><span>Integration</span><strong>${escapeHtml(request.integrationAlias || request.integrationName)}</strong></div>
        <div class="kv"><span>Action</span><strong>${escapeHtml(request.actionName)}</strong></div>
        <div class="kv"><span>Source</span><strong>${escapeHtml(request.source.replace(/_/g, ' '))}</strong></div>
        <div class="kv"><span>Expires</span><strong>${escapeHtml(request.expiresAt.toISOString())}</strong></div>
      </div>
      <p>${escapeHtml(redacted)}. Only the redacted preview is shown on this page.</p>
      <pre>${escapeHtml(preview)}</pre>` : ''}
    </section>
    <footer>
      ${actionControls('actions')}
    </footer>
  </main>
</body>
</html>`
}

async function loadApprovalRequestByToken(c: AppContext): Promise<{
  request: typeof approvalRequests.$inferSelect
  token: string
  tokenHash: string
} | null> {
  const token = c.req.query('token') || ''
  if (!token.startsWith('apr_link_')) return null

  const id = requiredParam(c, 'id')
  const now = new Date()
  if (isStableApprovalLinkToken(token)) {
    const [request] = await c.get('runtime').db.select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, id))
      .limit(1)

    if (!request || !request.approvalTokenExpiresAt) return null
    if (!approvalAccessModeAllowsHostedLinks(request.approvalAccessMode)) return null
    const valid = await verifyStableApprovalLinkToken(
      c.get('runtime').config.encryptionKey,
      token,
      request.id,
      request.approvalTokenExpiresAt,
      now,
    )
    if (!valid) return null
    return { request, token, tokenHash: await hashApprovalLinkToken(token) }
  }

  const tokenHash = await hashApprovalLinkToken(token)
  const [request] = await c.get('runtime').db.select()
    .from(approvalRequests)
    .where(and(
      eq(approvalRequests.id, id),
      eq(approvalRequests.approvalTokenHash, tokenHash),
      gt(approvalRequests.approvalTokenExpiresAt, now),
    ))
    .limit(1)

  if (!request || !request.approvalTokenExpiresAt) return null
  if (!approvalAccessModeAllowsHostedLinks(request.approvalAccessMode)) return null
  return { request, token, tokenHash }
}

async function applyApprovalDecision(
  runtime: Runtime,
  request: typeof approvalRequests.$inferSelect,
  decision: 'approved' | 'rejected' | 'canceled',
  actor: { type: string; id?: string | null },
  input: { reason?: string; metadata?: Record<string, unknown> },
  now: Date,
): Promise<{ request: typeof approvalRequests.$inferSelect; receipt: typeof approvalReceipts.$inferSelect | null; expired?: boolean } | null> {
  const db = runtime.db
  if (request.requestedByType === OPENAI_PUBLIC_REQUESTER && (actor.type !== 'session' || !actor.id)) return null
  if (request.status !== 'pending') return null
  if (request.expiresAt <= now) {
    const expired = await expireApprovalRequest(runtime, request, { now, actorType: actor.type, actorId: actor.id })
    if (expired) await signalApprovalStatusChange(runtime, expired)
    if (!expired) return null
    return { request: expired, receipt: null, expired: true }
  }

  const updated = await db.transaction(async (tx) => {
    const [updatedRequest] = await tx.update(approvalRequests)
      .set({ status: decision, decidedAt: now, updatedAt: now })
      .where(and(
        eq(approvalRequests.id, request.id),
        eq(approvalRequests.orgId, request.orgId),
        eq(approvalRequests.status, 'pending'),
        gt(approvalRequests.expiresAt, now),
      ))
      .returning()

    if (!updatedRequest) return null

    await tx.insert(approvalDecisions).values({
      approvalRequestId: request.id,
      orgId: request.orgId,
      workspaceId: request.workspaceId,
      decision,
      decidedByType: actor.type,
      decidedById: actor.id || null,
      reason: input.reason,
      metadata: input.metadata,
    })

    const receiptInsert = decision === 'approved'
      ? await buildApprovalReceiptInsert(updatedRequest, {
        actorType: actor.type,
        actorId: actor.id,
      })
      : null
    const [receipt] = receiptInsert
      ? await tx.insert(approvalReceipts).values(receiptInsert).returning()
      : [null]

    return { request: updatedRequest, receipt }
  })

  if (updated?.request) await signalApprovalStatusChange(runtime, updated.request)
  return updated
}

function scheduleApprovalWebhookDelivery(
  runtime: Runtime,
  request: typeof approvalRequests.$inferSelect,
  eventType: ApprovalLifecycleWebhookEvent,
  options: { receipt?: { id: string; expiresAt: Date } | null; reason?: string; metadata?: Record<string, unknown> } = {},
) {
  const promise = deliverApprovalLifecycleWebhooks(runtime, request, eventType, options)
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(promise)
  else promise.catch((error) => console.error(`[Approvals] Failed to deliver ${eventType} webhooks:`, error))
}

route.get('/approve/:id', async (c: AppContext) => {
  const loaded = await loadApprovalRequestByToken(c)
  if (!loaded) return c.html(renderApprovalPage(null, '', { error: 'This approval link is invalid.' }), 404)

  const now = new Date()
  let request = loaded.request
  if (request.status === 'pending' && request.expiresAt <= now) {
    request = await expireApprovalRequest(c.get('runtime'), request, { now }) || request
  }

  return c.html(renderApprovalPage(request, loaded.token))
})

route.get('/api/v1/approval-links/:id', async (c: AppContext) => {
  const loaded = await loadApprovalRequestByToken(c)
  if (!loaded) return errorResponse(c, 404, 'Approval link not found', 'APPROVAL_LINK_NOT_FOUND')
  return c.json({ approval: publicApprovalJson(loaded.request) })
})

async function decideApprovalByLink(c: AppContext, decision: 'approved' | 'rejected') {
  const loaded = await loadApprovalRequestByToken(c)
  if (!loaded) return c.html(renderApprovalPage(null, '', { error: 'This approval link is invalid.' }), 404)

  let reason: string | undefined
  if (c.req.header('content-type')?.includes('application/json')) {
    const parsed = approvalDecisionInputSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
    reason = parsed.data.reason
  } else {
    const body = await c.req.parseBody().catch(() => ({})) as Record<string, string | File>
    const value = body.reason
    reason = typeof value === 'string' && value.trim() ? value.trim() : undefined
  }

  const runtime = c.get('runtime')
  const updated = await applyApprovalDecision(
    runtime,
    loaded.request,
    decision,
    { type: 'approval_link', id: loaded.tokenHash.slice(0, 16) },
    { reason, metadata: { approvalLink: true } },
    new Date(),
  )

  if (!updated) {
    return c.html(renderApprovalPage(loaded.request, loaded.token, { error: `Approval request is already ${loaded.request.status}.` }), 409)
  }
  if (updated.expired) {
    return c.html(renderApprovalPage(updated.request, loaded.token, { error: 'This approval request has expired.' }), 409)
  }

  scheduleApprovalWebhookDelivery(runtime, updated.request, decision === 'approved' ? 'approval.approved' : 'approval.rejected', {
    receipt: updated.receipt,
    reason,
    metadata: { approvalLink: true },
  })
  const logPromise = logActivity(runtime.db, {
    orgId: updated.request.orgId,
    type: decision === 'approved' ? 'approval.approved' : 'approval.rejected',
    integrationName: updated.request.integrationName,
    actionName: updated.request.actionName,
    resourceId: updated.request.id,
    status: 'success',
    workspaceId: updated.request.workspaceId || undefined,
    metadata: {
      source: updated.request.source,
      decidedFrom: 'approval_link',
      integrationAlias: updated.request.integrationAlias,
      receiptId: updated.receipt?.id,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.html(renderApprovalPage(updated.request, loaded.token, {
    message: decision === 'approved' ? 'Approved. The requesting client can retry the action.' : 'Rejected. The action will stay blocked.',
  }))
}

route.post('/approve/:id/approve', (c: AppContext) => decideApprovalByLink(c, 'approved'))
route.post('/approve/:id/reject', (c: AppContext) => decideApprovalByLink(c, 'rejected'))

route.post('/api/v1/approval-policies', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const body = await c.req.json()
  const parsed = approvalPolicyCreateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const source = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const scopeError = await requirePolicyScope(c, parsed.data.workspaceId)
  if (scopeError) return scopeError

  try {
    const [policy] = await runtime.db.insert(approvalPolicies).values({
      ...parsed.data,
      orgId,
      workspaceId: parsed.data.workspaceId || null,
      createdBy: c.get('userId') || null,
    }).returning()

    const logPromise = logActivity(runtime.db, {
      orgId,
      type: 'approval.policy.created',
      resourceId: policy.id,
      status: 'success',
      userId: c.get('userId'),
      workspaceId: policy.workspaceId || undefined,
      metadata: { source, name: policy.name, decision: policy.decision },
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

    return c.json({ policy }, 201)
  } catch (error) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Approval policy already exists', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/approval-policies', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const db = c.get('runtime').db
  const workspaceId = c.req.query('workspaceId')
  if (workspaceId) {
    const scopeError = await requirePolicyScope(c, workspaceId)
    if (scopeError) return scopeError
  }

  const allowedWorkspaceIds = getAllowedWorkspaceIds(c.get('authContext'))
  const conditions: SQL[] = [eq(approvalPolicies.orgId, orgId)]
  if (workspaceId) {
    conditions.push(eq(approvalPolicies.workspaceId, workspaceId))
  } else if (allowedWorkspaceIds) {
    if (allowedWorkspaceIds.length === 0) return c.json({ policies: [], total: 0 })
    conditions.push(inArray(approvalPolicies.workspaceId, allowedWorkspaceIds))
  }

  const policies = await db.select()
    .from(approvalPolicies)
    .where(and(...conditions))
    .orderBy(asc(approvalPolicies.priority), asc(approvalPolicies.createdAt))

  return c.json({ policies, total: policies.length })
})

route.get('/api/v1/approval-policies/:id', requireOrg, async (c: AppContext) => {
  const loaded = await loadScopedApprovalPolicy(c, requiredParam(c, 'id'))
  if (!loaded) return errorResponse(c, 404, 'Approval policy not found', 'APPROVAL_POLICY_NOT_FOUND')
  if ('accessError' in loaded) return errorResponse(c, loaded.accessError.status, loaded.accessError.message, loaded.accessError.code)
  return c.json({ policy: loaded.policy })
})

route.patch('/api/v1/approval-policies/:id', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  const runtime = c.get('runtime')
  const body = await c.req.json()
  const parsed = approvalPolicyUpdateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  const source = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const loaded = await loadScopedApprovalPolicy(c, requiredParam(c, 'id'))
  if (!loaded) return errorResponse(c, 404, 'Approval policy not found', 'APPROVAL_POLICY_NOT_FOUND')
  if ('accessError' in loaded) return errorResponse(c, loaded.accessError.status, loaded.accessError.message, loaded.accessError.code)

  if (parsed.data.workspaceId !== undefined && parsed.data.workspaceId !== loaded.policy.workspaceId) {
    const scopeError = await requirePolicyScope(c, parsed.data.workspaceId)
    if (scopeError) return scopeError
  }

  const updates = Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== undefined)
  )
  if (Object.keys(updates).length === 0) {
    return errorResponse(c, 400, 'No fields to update', 'NO_UPDATES')
  }

  const [policy] = await runtime.db.update(approvalPolicies)
    .set({ ...updates, updatedAt: new Date() })
    .where(and(eq(approvalPolicies.id, loaded.policy.id), eq(approvalPolicies.orgId, c.get('orgId'))))
    .returning()

  const logPromise = logActivity(runtime.db, {
    orgId: c.get('orgId'),
    type: 'approval.policy.updated',
    resourceId: policy.id,
    status: 'success',
    userId: c.get('userId'),
    workspaceId: policy.workspaceId || undefined,
    metadata: { source, name: policy.name, decision: policy.decision },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ policy })
})

route.delete('/api/v1/approval-policies/:id', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  const runtime = c.get('runtime')
  const source = requestActivitySource(c.get('authContext'), {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })
  const loaded = await loadScopedApprovalPolicy(c, requiredParam(c, 'id'))
  if (!loaded) return errorResponse(c, 404, 'Approval policy not found', 'APPROVAL_POLICY_NOT_FOUND')
  if ('accessError' in loaded) return errorResponse(c, loaded.accessError.status, loaded.accessError.message, loaded.accessError.code)

  const [deleted] = await runtime.db.delete(approvalPolicies)
    .where(and(eq(approvalPolicies.id, loaded.policy.id), eq(approvalPolicies.orgId, c.get('orgId'))))
    .returning({ id: approvalPolicies.id })

  if (!deleted) return errorResponse(c, 404, 'Approval policy not found', 'APPROVAL_POLICY_NOT_FOUND')

  const logPromise = logActivity(runtime.db, {
    orgId: c.get('orgId'),
    type: 'approval.policy.deleted',
    resourceId: loaded.policy.id,
    status: 'success',
    userId: c.get('userId'),
    workspaceId: loaded.policy.workspaceId || undefined,
    metadata: { source, name: loaded.policy.name },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)

  return c.json({ deleted: true, id: deleted.id })
})

route.post('/api/v1/approval-policies/test', requireOrg, async (c: AppContext) => {
  const body = await c.req.json()
  const parsed = approvalPolicyTestSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const scopeError = await requirePolicyScope(c, parsed.data.policy.workspaceId || parsed.data.context.workspaceId)
  if (scopeError) return scopeError

  const policy = { ...parsed.data.policy, id: 'test-policy' }
  const evaluation = evaluateApprovalPolicies([policy], {
    orgId: c.get('orgId'),
    workspaceId: parsed.data.context.workspaceId || parsed.data.policy.workspaceId || null,
    endUserId: parsed.data.context.endUserId || null,
    source: parsed.data.context.source,
    mcpServerId: parsed.data.context.mcpServerId || null,
    workspaceIntegrationId: parsed.data.context.workspaceIntegrationId || null,
    integrationName: parsed.data.context.integrationName,
    integrationAlias: parsed.data.context.integrationAlias || null,
    actionName: parsed.data.context.actionName,
    connectionStrategy: parsed.data.context.connectionStrategy || null,
    connectionScopeSummary: parsed.data.context.connectionScopeSummary || null,
    partialIds: parsed.data.context.partialIds,
    enforcedKeys: parsed.data.context.enforcedKeys,
    input: parsed.data.context.input,
    idempotencyKey: parsed.data.context.idempotencyKey || null,
    actionCategories: parsed.data.context.actionCategories,
  })

  return c.json({
    decision: evaluation.decision,
    matched: !!evaluation.matchedPolicy,
    reasons: evaluation.reasons,
  })
})

route.get('/api/v1/approvals', requireOrg, async (c: AppContext) => {
  const parsed = approvalRequestQuerySchema.safeParse({
    workspaceId: c.req.query('workspaceId'),
    status: c.req.query('status'),
    source: c.req.query('source'),
    integrationName: c.req.query('integrationName'),
    actionName: c.req.query('actionName'),
    limit: c.req.query('limit'),
    cursor: c.req.query('cursor'),
  })
  if (!parsed.success) return errorResponse(c, 400, 'Invalid query', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const orgId = c.get('orgId')
  const db = c.get('runtime').db
  const authContext = c.get('authContext')
  const { workspaceId, status, source, integrationName, actionName, limit, cursor } = parsed.data
  const position = cursor ? decodeApprovalCursor(cursor) : null
  if (cursor && !position) return errorResponse(c, 400, 'Invalid approval cursor', 'VALIDATION_ERROR')

  if (workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, authContext, orgId, workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  const allowedWorkspaceIds = getAllowedWorkspaceIds(authContext)
  const conditions: SQL[] = [eq(approvalRequests.orgId, orgId)]
  if (workspaceId) conditions.push(eq(approvalRequests.workspaceId, workspaceId))
  if (!workspaceId && allowedWorkspaceIds) {
    if (allowedWorkspaceIds.length === 0) return c.json({ approvals: [], total: 0, nextCursor: null })
    conditions.push(inArray(approvalRequests.workspaceId, allowedWorkspaceIds))
  }
  const now = new Date()
  if (status === 'history') conditions.push(or(ne(approvalRequests.status, 'pending'), lte(approvalRequests.expiresAt, now))!)
  else if (status) conditions.push(eq(approvalRequests.status, status))
  if (status === 'pending') conditions.push(gt(approvalRequests.expiresAt, now))
  if (position) conditions.push(or(
    lt(approvalRequests.createdAt, position.createdAt),
    and(eq(approvalRequests.createdAt, position.createdAt), lt(approvalRequests.id, position.id)),
  )!)
  if (source) conditions.push(eq(approvalRequests.source, source))
  if (integrationName) conditions.push(eq(approvalRequests.integrationName, integrationName))
  if (actionName) conditions.push(eq(approvalRequests.actionName, actionName))

  const approvals = await db
    .select()
    .from(approvalRequests)
    .where(and(...conditions))
    .orderBy(desc(approvalRequests.createdAt), desc(approvalRequests.id))
    .limit(limit + 1)

  const page = approvals.slice(0, limit)
  const nextCursor = approvals.length > limit ? encodeApprovalCursor(page[page.length - 1]) : null
  const settledPage = await Promise.all(page.map(async request => request.status === 'pending' && new Date(request.expiresAt) <= now
    ? await expireApprovalRequest(c.get('runtime'), request, { now }) || request
    : request))
  return c.json({ approvals: settledPage.map(approval => approvalResponseJson(approval)), total: page.length, nextCursor })
})

route.get('/api/v1/approvals/:id', requireOrg, async (c: AppContext) => {
  const loaded = await loadScopedApprovalRequest(c, requiredParam(c, 'id'))
  if (!loaded) return errorResponse(c, 404, 'Approval request not found', 'APPROVAL_NOT_FOUND')
  if ('accessError' in loaded) return errorResponse(c, loaded.accessError.status, loaded.accessError.message, loaded.accessError.code)
  const runtime = c.get('runtime')
  let request = loaded.request
  if (request.status === 'pending' && request.expiresAt <= new Date()) {
    request = await expireApprovalRequest(runtime, request) || request
  }
  const reviewAccess = await approvalReviewAccess(c, request)
  const deliveries = await runtime.db.select().from(webhookDeliveries)
    .where(and(
      eq(webhookDeliveries.orgId, loaded.request.orgId),
      eq(webhookDeliveries.resourceType, 'approval_request'),
      eq(webhookDeliveries.resourceId, loaded.request.id),
    ))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(10)
  return c.json({ approval: { ...approvalResponseJson(request, deliveries), reviewAccess } })
})

async function decideApproval(c: AppContext, decision: 'approved' | 'rejected' | 'canceled') {
  const parsed = approvalDecisionInputSchema.safeParse(await c.req.json().catch(() => ({})))
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const db = runtime.db
  const now = new Date()
  const id = requiredParam(c, 'id')
  const authContext = c.get('authContext')
  const decisionSource = requestActivitySource(authContext, {
    source: c.req.header('x-source'),
    weavzSource: c.req.header('x-weavz-source'),
  })

  const loaded = await loadScopedApprovalRequest(c, id)
  if (!loaded) return errorResponse(c, 404, 'Approval request not found', 'APPROVAL_NOT_FOUND')
  if ('accessError' in loaded) return errorResponse(c, loaded.accessError.status, loaded.accessError.message, loaded.accessError.code)
  const request = loaded.request
  const decisionAccess = await approvalReviewAccess(c, request)
  if (!decisionAccess.canDecide) return errorResponse(c, 403, decisionAccess.reason!, decisionAccess.code!)

  if (request.status !== 'pending') {
    return errorResponse(c, 409, `Approval request is already ${request.status}`, 'APPROVAL_ALREADY_DECIDED')
  }
  const updated = await applyApprovalDecision(runtime, request, decision, {
    type: authContext?.authMethod || 'unknown',
    id: approvalActorId(c),
  }, {
    reason: parsed.data.reason,
    metadata: parsed.data.metadata,
  }, now)

  if (!updated) return errorResponse(c, 409, 'Approval request could not be updated', 'APPROVAL_UPDATE_CONFLICT')
  if (updated.expired) {
    return errorResponse(c, 409, 'Approval request expired', 'APPROVAL_EXPIRED')
  }

  const activityType = decision === 'approved'
    ? 'approval.approved'
    : decision === 'rejected'
      ? 'approval.rejected'
      : 'approval.canceled'
  const logPromise = logActivity(db, {
    orgId,
    type: activityType,
    integrationName: request.integrationName,
    actionName: request.actionName,
    resourceId: request.id,
    status: 'success',
    userId: c.get('userId'),
    workspaceId: request.workspaceId || undefined,
    metadata: {
      source: request.source,
      decidedFrom: decisionSource,
      integrationAlias: request.integrationAlias,
      receiptId: updated.receipt?.id,
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
  recordOperationSpan({
    runtime,
    context: c.get('observability'),
    logger: c.get('logger'),
    name: 'weavz.approval.decide',
    startedAt: Date.now(),
    attributes: {
      'org.id': orgId,
      'workspace.id': request.workspaceId,
      'approval.id': request.id,
      'approval.decision': decision,
      'approval.source': request.source,
      'integration.name': request.integrationName,
      'integration.alias': request.integrationAlias,
      'action.name': request.actionName,
      'auth.method': authContext?.authMethod,
    },
    alwaysExport: true,
  })
  scheduleApprovalWebhookDelivery(runtime, updated.request, activityType, {
    receipt: updated.receipt,
    reason: parsed.data.reason,
    metadata: parsed.data.metadata,
  })

  return c.json({
    approval: approvalResponseJson(updated.request),
    receipt: updated.receipt ? { id: updated.receipt.id, expiresAt: updated.receipt.expiresAt } : null,
  })
}

route.post('/api/v1/approvals/:id/approve', requireOrg, (c: AppContext) => decideApproval(c, 'approved'))
route.post('/api/v1/approvals/:id/reject', requireOrg, (c: AppContext) => decideApproval(c, 'rejected'))
route.post('/api/v1/approvals/:id/cancel', requireOrg, (c: AppContext) => decideApproval(c, 'canceled'))

export default route
