import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { oauthApps, appWebhookSecrets, organizations, mcpServers, members, adminEntitlementGrants, voucherCodes, type Database } from '@weavz/core/db'
import { eq, and, isNull, desc, sql } from 'drizzle-orm'
import { encryptObject } from '@weavz/core/crypto'
import { checkWorkspaceAccess, isConfiguredServiceKey, requireOrgScope, type AuthContext } from '@weavz/core/auth'
import { ACTION_ADDONS, KV_ADDONS, SANDBOX_ADDONS, STORAGE_ADDONS, checkResourceQuota, invalidatePlanCache, isBillingEnforced, getPlanLimits, PLAN_HIERARCHY, generateVoucherCode, hashVoucherCode, normalizeVoucherCode, voucherCodePrefix, type AddonDef, type PlanName } from '@weavz/core/billing'
import type { RuntimeConfig } from '@weavz/core/providers'
import type { Auth } from '@weavz/core/auth'
import { setWebhookSecret, deleteWebhookSecret } from '../lib/app-events/app-event-routing'
import { getPresignedUrl as r2PresignedUrl, sanitizePath } from '@weavz/core/storage'
import { getIntegrationAuthConfig } from '@weavz/core/integrations'
import INTEGRATION_REGISTRY from '../../../packages/core/src/integrations/integration-registry.json'
import { logActivity, serializeError } from '@weavz/core/observability'
import { isProductAdminEmail, getProductAdminEmails } from '../lib/product-admin'
import { createOAuthAppSchema, webhookSecretSchema } from '../schemas/members'
import { SLUG_REGEX } from '../schemas/workspaces'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import { auditBillingCatalog } from '../lib/billing/catalog-audit'
import { getStripeClient } from '@weavz/core/billing'
import type { AppBindings, AppContext } from './_helpers'
import { requireDashboardSession, requireOrg, errorResponse, isUniqueViolation, requiredParam, zodErrorDetails } from './_helpers'
import { z } from 'zod'

const route = new Hono<AppBindings>()

type ProductAdminSession = {
  user: {
    id: string
    name: string
    email: string
    image: string | null
  }
}

type Row = Record<string, unknown>

const PLAN_NAMES = ['free', 'pro', 'team', 'scale', 'enterprise'] as const
const VOUCHER_PLAN_NAMES = ['pro', 'team', 'scale'] as const
const ADMIN_GRANT_MAX_MONTHS = 36
const VOUCHER_MAX_REDEMPTIONS = 100_000
const ADDON_CATALOG: Array<{ addon: AddonDef; category: 'actions' | 'sandbox' | 'storage' | 'kv' }> = [
  ...ACTION_ADDONS.map(addon => ({ addon, category: 'actions' as const })),
  ...SANDBOX_ADDONS.map(addon => ({ addon, category: 'sandbox' as const })),
  ...STORAGE_ADDONS.map(addon => ({ addon, category: 'storage' as const })),
  ...KV_ADDONS.map(addon => ({ addon, category: 'kv' as const })),
]

const createEntitlementGrantSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('plan'),
    plan: z.enum(PLAN_NAMES),
    months: z.coerce.number().int().min(1).max(ADMIN_GRANT_MAX_MONTHS),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    type: z.literal('addon'),
    addonId: z.string().min(1),
    quantity: z.coerce.number().int().min(1).max(10).default(1),
    months: z.coerce.number().int().min(1).max(ADMIN_GRANT_MAX_MONTHS),
    reason: z.string().trim().max(500).optional(),
  }),
])

const voucherCommonSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(64).optional(),
  redemptionMode: z.enum(['generic', 'one_off']).default('generic'),
  maxRedemptions: z.coerce.number().int().min(2).max(VOUCHER_MAX_REDEMPTIONS).nullable().optional(),
  durationMonths: z.coerce.number().int().min(1).max(ADMIN_GRANT_MAX_MONTHS),
  validFrom: z.coerce.date().optional(),
  validUntil: z.coerce.date().nullable().optional(),
  targetOrgId: z.string().trim().min(1).max(255).optional(),
  reason: z.string().trim().max(500).optional(),
})

const createVoucherSchema = z.discriminatedUnion('type', [
  voucherCommonSchema.extend({
    type: z.literal('plan'),
    plan: z.enum(VOUCHER_PLAN_NAMES),
  }),
  voucherCommonSchema.extend({
    type: z.literal('addon'),
    addonId: z.string().min(1),
    quantity: z.coerce.number().int().min(1).max(10).default(1),
  }),
])

function queryRows<T extends Row = Row>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  const rows = (result as { rows?: unknown })?.rows
  return Array.isArray(rows) ? rows as T[] : []
}

function numberValue(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function dateValue(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return null
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date)
  next.setMonth(next.getMonth() + months)
  return next
}

function findAddon(addonId: string) {
  return ADDON_CATALOG.find(item => item.addon.id === addonId)
}

function addonAmountLabel(addon: AddonDef, quantity: number): string {
  const total = addon.amount * quantity
  switch (addon.unit) {
    case 'actions':
      return `${total.toLocaleString()} actions`
    case 'sandbox_hours':
      return `${Math.round(total / 3600).toLocaleString()} sandbox hours`
    case 'storage_bytes':
      return `${Math.round(total / (1024 * 1024 * 1024)).toLocaleString()} GB storage`
    case 'kv_entries':
      return `${total.toLocaleString()} KV entries`
  }
}

async function getEntitlementGrantDetail(db: Database, grantId: string): Promise<Row | null> {
  const result = await db.execute(sql`
    select
      g.id,
      g.org_id as "orgId",
      o.name as "orgName",
      g.type,
      g.plan,
      g.addon_id as "addonId",
      g.quantity,
      g.starts_at as "startsAt",
      g.expires_at as "expiresAt",
      g.reason,
      g.granted_by as "grantedBy",
      gu.email as "grantedByEmail",
      g.revoked_at as "revokedAt",
      g.revoked_by as "revokedBy",
      ru.email as "revokedByEmail",
      g.created_at as "createdAt"
    from admin_entitlement_grants g
    inner join organizations o on o.id = g.org_id
    left join users gu on gu.id = g.granted_by
    left join users ru on ru.id = g.revoked_by
    where g.id = ${grantId}
    limit 1
  `)
  return queryRows(result)[0] ?? null
}

async function getVoucherDetail(db: Database, voucherId: string): Promise<Row | null> {
  const result = await db.execute(sql`
    select
      v.id,
      v.code_prefix as "codePrefix",
      v.name,
      v.redemption_mode as "redemptionMode",
      v.type,
      v.plan,
      v.addon_id as "addonId",
      v.quantity,
      v.duration_months as "durationMonths",
      v.valid_from as "validFrom",
      v.valid_until as "validUntil",
      v.max_redemptions as "maxRedemptions",
      v.redemption_count as "redemptionCount",
      v.target_org_id as "targetOrgId",
      target.name as "targetOrgName",
      v.reason,
      v.created_by as "createdBy",
      cu.email as "createdByEmail",
      v.revoked_at as "revokedAt",
      v.revoked_by as "revokedBy",
      ru.email as "revokedByEmail",
      v.created_at as "createdAt",
      v.updated_at as "updatedAt",
      red.last_redeemed_at as "lastRedeemedAt"
    from voucher_codes v
    left join organizations target on target.id = v.target_org_id
    left join users cu on cu.id = v.created_by
    left join users ru on ru.id = v.revoked_by
    left join lateral (
      select max(redeemed_at) as last_redeemed_at
      from voucher_redemptions
      where voucher_id = v.id
    ) red on true
    where v.id = ${voucherId}
    limit 1
  `)
  return queryRows(result)[0] ?? null
}

function serializeEntitlementGrant(row: Row): Row {
  return {
    ...row,
    quantity: numberValue(row.quantity),
    startsAt: dateValue(row.startsAt),
    expiresAt: dateValue(row.expiresAt),
    revokedAt: dateValue(row.revokedAt),
    createdAt: dateValue(row.createdAt),
  }
}

function safeVoucherCodeDisplay(value: unknown): string {
  const display = typeof value === 'string' ? value.trim() : ''
  if (!display) return 'code'
  if (display.includes('...') || /\b\d+-char code\b/.test(display)) return display

  try {
    return voucherCodePrefix(display)
  } catch {
    return 'code'
  }
}

function serializeVoucher(row: Row): Row {
  const maxRedemptions = row.maxRedemptions === null || row.maxRedemptions === undefined
    ? null
    : numberValue(row.maxRedemptions)
  const redemptionCount = numberValue(row.redemptionCount)
  const validFrom = dateValue(row.validFrom)
  const validUntil = dateValue(row.validUntil)
  const revokedAt = dateValue(row.revokedAt)
  const now = Date.now()
  const expiresAtMs = validUntil ? new Date(validUntil).getTime() : null
  const validFromMs = validFrom ? new Date(validFrom).getTime() : null
  const status = revokedAt
    ? 'revoked'
    : validFromMs && validFromMs > now
      ? 'scheduled'
      : expiresAtMs && expiresAtMs <= now
        ? 'expired'
        : maxRedemptions !== null && redemptionCount >= maxRedemptions
          ? 'exhausted'
          : 'active'

  return {
    ...row,
    codePrefix: safeVoucherCodeDisplay(row.codePrefix),
    quantity: numberValue(row.quantity),
    durationMonths: numberValue(row.durationMonths),
    maxRedemptions,
    redemptionCount,
    validFrom,
    validUntil,
    revokedAt,
    createdAt: dateValue(row.createdAt),
    updatedAt: dateValue(row.updatedAt),
    lastRedeemedAt: dateValue(row.lastRedeemedAt),
    status,
  }
}

function serializeVoucherRedemption(row: Row): Row {
  return {
    ...row,
    codePrefix: safeVoucherCodeDisplay(row.codePrefix),
    redeemedAt: dateValue(row.redeemedAt),
  }
}

function voucherActivityMetadata(voucher: Row, extra?: Record<string, unknown>) {
  return {
    voucherId: voucher.id,
    voucherName: voucher.name,
    redemptionMode: voucher.redemptionMode,
    voucherType: voucher.type,
    plan: voucher.plan,
    addonId: voucher.addonId,
    quantity: numberValue(voucher.quantity),
    durationMonths: numberValue(voucher.durationMonths),
    targetOrgId: voucher.targetOrgId,
    ...extra,
  }
}

async function safeAdminQuery<T>(c: AppContext, label: string, query: PromiseLike<T>): Promise<T> {
  try {
    return await query
  } catch (error) {
    c.get('logger')?.error('admin.overview.query_failed', {
      query: label,
      error: serializeError(error),
    })
    // An empty fallback looks like a real zero and can falsely report a healthy
    // platform. Keep the last complete client snapshot and surface a refresh error.
    throw new HTTPException(503, { message: 'Admin statistics could not be loaded. Refresh to try again.', cause: error })
  }
}

function currentBillingPeriodStart(): string {
  const now = new Date()
  // Raw SQL parameters do not use Drizzle's timestamp column encoder.
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
}

function serializeLimit(value: number): number | null {
  return value === Infinity ? null : value
}

function serializePlanLimitSummary(plan: string) {
  const limits = getPlanLimits((['free', 'pro', 'team', 'scale', 'enterprise'].includes(plan) ? plan : 'free') as PlanName)
  return {
    actions: serializeLimit(limits.actions),
    connections: serializeLimit(limits.connections),
    mcpServers: serializeLimit(limits.mcpServers),
    workspaces: serializeLimit(limits.workspaces),
    members: serializeLimit(limits.members),
    apiKeys: serializeLimit(limits.apiKeys),
    endUsers: serializeLimit(limits.endUsers),
    storageBytes: serializeLimit(limits.storageBytes),
    kvEntries: serializeLimit(limits.kvEntries),
  }
}

async function requireProductAdminSession(c: AppContext): Promise<ProductAdminSession | Response> {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return errorResponse(c, 503, 'Auth not configured', 'AUTH_DISABLED')

  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Not authenticated', 'UNAUTHENTICATED')

  const runtime = c.get('runtime')
  if (!isProductAdminEmail(session.user.email, runtime.config)) {
    return errorResponse(c, 403, 'Recognized product admin required', 'PRODUCT_ADMIN_REQUIRED')
  }

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image ?? null,
    },
  }
}

// ── Internal Product Admin API ───────────────────────────────────────

route.get('/api/internal/admin/billing-catalog', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store')
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin
  const { config } = c.get('runtime')
  try {
    const audit = await auditBillingCatalog(getStripeClient(config), config)
    return c.json(audit, audit.status === 'unavailable' ? 503 : 200)
  } catch {
    // Client initialization errors must not expose credentials or provider
    // objects, and unavailable verification must never look like a pass.
    return c.json({ billingEnabled: !!config.stripeSecretKey, status: 'unavailable', prices: [], portal: null }, 503)
  }
})

route.get('/api/internal/admin/overview', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const runtime = c.get('runtime')
  const { db } = runtime
  const periodStart = currentBillingPeriodStart()
  const adminEmails = getProductAdminEmails(runtime.config)
  const productAdminEmailCondition = adminEmails.length
    ? sql`lower(u.email) in (${sql.join(adminEmails.map(email => sql`${email.toLowerCase()}`), sql`, `)})`
    : sql`false`

  const [overviewResult, orgResult, workspaceResult, userResult, planResult, grantResult, activityResult, integrationResult, mcpResult, apiKeyResult, webhookResult] = await Promise.all([
    safeAdminQuery(c, 'overview', db.execute(sql`
      select
        (select count(*)::int from organizations) as "organizations",
        (select count(*)::int from users) as "users",
        (select count(*)::int from users u where ${productAdminEmailCondition}) as "productAdminUsers",
        (select count(*)::int from users u where not (${productAdminEmailCondition}) and not exists (
          select 1 from members m where m.user_id = u.id and (m.role like '%owner%' or m.role like '%admin%')
        )) as "memberOnlyUsers",
        (select count(*)::int from members) as "members",
        (select count(distinct user_id)::int from members where role like '%owner%' or role like '%admin%') as "orgAdminUsers",
        (select count(*)::int from admin_entitlement_grants where revoked_at is null and starts_at <= now() and expires_at > now()) as "activeEntitlementGrants",
        (select count(*)::int from admin_entitlement_grants where type = 'plan' and revoked_at is null and starts_at <= now() and expires_at > now()) as "activePlanGrants",
        (select count(*)::int from admin_entitlement_grants where type = 'addon' and revoked_at is null and starts_at <= now() and expires_at > now()) as "activeAddonGrants",
        (select count(*)::int from workspaces) as "workspaces",
        (select count(*)::int from workspaces where suspended_at is not null or suspended = true) as "suspendedWorkspaces",
        (select count(*)::int from connections where status = 'ACTIVE' and suspended_at is null and coalesce(suspended, false) = false) as "activeConnections",
        (select count(*)::int from connections where status <> 'ACTIVE' or suspended_at is not null or suspended = true) as "connectionsNeedingAttention",
        (select count(*)::int from mcp_servers) as "mcpServers",
        (select count(*)::int from mcp_servers where mode = 'CODE') as "codeMcpServers",
        (select count(*)::int from api_keys) as "apiKeys",
        (select count(*)::int from trigger_sources) as "triggers",
        (select count(*)::int from end_users) as "endUsers",
        (select count(*)::int from approval_requests where status = 'pending') as "pendingApprovals",
        (select count(distinct org_id)::int from activity_log where created_at >= now() - interval '30 days') as "activeOrganizations30d",
        (select coalesce(sum(action_executions), 0)::int from usage_records where period_start = ${periodStart}) as "actionExecutionsThisMonth",
        (select coalesce(sum(code_executions), 0)::int from usage_records where period_start = ${periodStart}) as "codeExecutionsThisMonth",
        (select coalesce(sum(sandbox_seconds), 0)::int from usage_records where period_start = ${periodStart}) as "sandboxSecondsThisMonth"
    `)),
    safeAdminQuery(c, 'organizations', db.execute(sql`
      select
        o.id,
        o.name,
        o.slug,
        o.created_at as "createdAt",
        o.updated_at as "updatedAt",
        case
          when coalesce(plan_grant.plan_rank, -1) > coalesce(sub.plan_rank, 0) then plan_grant.plan
          when sub.ended_at is not null then 'free'
          else coalesce(sub.plan, 'free')
        end as "plan",
        case
          when coalesce(plan_grant.plan_rank, -1) > coalesce(sub.plan_rank, 0) then 'manual_grant'
          when sub.ended_at is not null then 'ended'
          else sub.status
        end as "subscriptionStatus",
        sub.period_end as "periodEnd",
        sub.billing_interval as "billingInterval",
        plan_grant.plan as "activePlanGrant",
        plan_grant.expires_at as "activePlanGrantExpiresAt",
        coalesce(ent.active_grant_count, 0)::int as "activeGrantCount",
        coalesce(ent.active_addon_grant_count, 0)::int as "activeAddonGrantCount",
        coalesce(w.workspace_count, 0)::int as "workspaceCount",
        coalesce(w.suspended_workspace_count, 0)::int as "suspendedWorkspaceCount",
        coalesce(mem.member_count, 0)::int as "memberCount",
        coalesce(mem.admin_member_count, 0)::int as "adminMemberCount",
        coalesce(mem.owner_member_count, 0)::int as "ownerMemberCount",
        mem.owner_emails as "ownerEmails",
        mem.admin_emails as "adminEmails",
        coalesce(conn.connection_count, 0)::int as "connectionCount",
        coalesce(conn.connection_attention_count, 0)::int as "connectionAttentionCount",
        coalesce(mcp.mcp_server_count, 0)::int as "mcpServerCount",
        coalesce(mcp.suspended_mcp_server_count, 0)::int as "suspendedMcpServerCount",
        coalesce(keys.api_key_count, 0)::int as "apiKeyCount",
        coalesce(eu.end_user_count, 0)::int as "endUserCount",
        coalesce(tr.trigger_count, 0)::int as "triggerCount",
        coalesce(ap.pending_approval_count, 0)::int as "pendingApprovalCount",
        coalesce(usage.action_executions, 0)::int as "actionExecutionsThisMonth",
        coalesce(usage.code_executions, 0)::int as "codeExecutionsThisMonth",
        usage.updated_at as "usageUpdatedAt",
        act.last_activity_at as "lastActivityAt",
        case
          when coalesce(ap.pending_approval_count, 0) > 0
            or coalesce(conn.connection_attention_count, 0) > 0
            or coalesce(w.suspended_workspace_count, 0) > 0
            or coalesce(mcp.suspended_mcp_server_count, 0) > 0 then 'attention'
          when act.last_activity_at >= now() - interval '14 days' then 'active'
          else 'quiet'
        end as "status"
      from organizations o
      left join lateral (
        select plan, status, period_end, billing_interval, ended_at
          , case
              when ended_at is not null then 0
              when plan = 'enterprise' then 4
              when plan = 'scale' then 3
              when plan = 'team' then 2
              when plan = 'pro' then 1
              else 0
            end as plan_rank
        from subscriptions
        where reference_id = o.id
          and status in ('active', 'trialing', 'canceled')
        order by period_end desc nulls last, created_at desc
        limit 1
      ) sub on true
      left join lateral (
        select
          plan,
          expires_at,
          case
            when plan = 'enterprise' then 4
            when plan = 'scale' then 3
            when plan = 'team' then 2
            when plan = 'pro' then 1
            else 0
          end as plan_rank
        from admin_entitlement_grants
        where org_id = o.id
          and type = 'plan'
          and revoked_at is null
          and starts_at <= now()
          and expires_at > now()
        order by plan_rank desc, expires_at desc
        limit 1
      ) plan_grant on true
      left join lateral (
        select
          count(*)::int as active_grant_count,
          count(*) filter (where type = 'addon')::int as active_addon_grant_count
        from admin_entitlement_grants
        where org_id = o.id
          and revoked_at is null
          and starts_at <= now()
          and expires_at > now()
      ) ent on true
      left join lateral (
        select
          count(*)::int as workspace_count,
          count(*) filter (where suspended_at is not null or suspended = true)::int as suspended_workspace_count
        from workspaces
        where org_id = o.id
      ) w on true
      left join lateral (
        select
          count(*)::int as member_count,
          count(*) filter (where role like '%owner%' or role like '%admin%')::int as admin_member_count,
          count(*) filter (where role like '%owner%')::int as owner_member_count,
          string_agg(distinct u.email, ', ' order by u.email) filter (where m.role like '%owner%') as owner_emails,
          string_agg(distinct u.email, ', ' order by u.email) filter (where m.role like '%admin%') as admin_emails
        from members m
        left join users u on u.id = m.user_id
        where m.organization_id = o.id
      ) mem on true
      left join lateral (
        select
          count(*)::int as connection_count,
          count(*) filter (where status <> 'ACTIVE' or suspended_at is not null or suspended = true)::int as connection_attention_count
        from connections
        where org_id = o.id
      ) conn on true
      left join lateral (
        select
          count(*)::int as mcp_server_count,
          count(*) filter (where suspended_at is not null or suspended = true)::int as suspended_mcp_server_count
        from mcp_servers
        where org_id = o.id
      ) mcp on true
      left join lateral (select count(*)::int as api_key_count from api_keys where org_id = o.id) keys on true
      left join lateral (select count(*)::int as end_user_count from end_users where org_id = o.id) eu on true
      left join lateral (select count(*)::int as trigger_count from trigger_sources where org_id = o.id) tr on true
      left join lateral (select count(*)::int as pending_approval_count from approval_requests where org_id = o.id and status = 'pending') ap on true
      left join lateral (
        select action_executions, code_executions, updated_at
        from usage_records
        where org_id = o.id and period_start = ${periodStart}
        limit 1
      ) usage on true
      left join lateral (select max(created_at) as last_activity_at from activity_log where org_id = o.id) act on true
      order by o.created_at desc
      limit 200
    `)),
    safeAdminQuery(c, 'workspaces', db.execute(sql`
      select
        w.id,
        w.org_id as "orgId",
        o.name as "orgName",
        w.name,
        w.slug,
        w.suspended,
        w.suspended_at as "suspendedAt",
        w.suspend_reason as "suspendReason",
        w.created_at as "createdAt",
        w.updated_at as "updatedAt",
        coalesce(wi.integration_count, 0)::int as "integrationCount",
        coalesce(conn.connection_count, 0)::int as "connectionCount",
        coalesce(conn.connection_attention_count, 0)::int as "connectionAttentionCount",
        coalesce(mcp.mcp_server_count, 0)::int as "mcpServerCount",
        coalesce(tr.trigger_count, 0)::int as "triggerCount",
        coalesce(eu.end_user_count, 0)::int as "endUserCount",
        act.last_activity_at as "lastActivityAt"
      from workspaces w
      inner join organizations o on o.id = w.org_id
      left join lateral (select count(*)::int as integration_count from workspace_integrations where workspace_id = w.id) wi on true
      left join lateral (
        select
          count(*)::int as connection_count,
          count(*) filter (where status <> 'ACTIVE' or suspended_at is not null or suspended = true)::int as connection_attention_count
        from connections
        where workspace_id = w.id
      ) conn on true
      left join lateral (select count(*)::int as mcp_server_count from mcp_servers where workspace_id = w.id) mcp on true
      left join lateral (select count(*)::int as trigger_count from trigger_sources where connection_resolve->>'workspaceId' = w.id::text) tr on true
      left join lateral (select count(*)::int as end_user_count from end_users where workspace_id = w.id) eu on true
      left join lateral (select max(created_at) as last_activity_at from activity_log where workspace_id = w.id) act on true
      order by w.created_at desc
      limit 200
    `)),
    safeAdminQuery(c, 'users', db.execute(sql`
      select
        u.id,
        u.name,
        u.email,
        u.image,
        u.email_verified as "emailVerified",
        u.created_at as "createdAt",
        u.updated_at as "updatedAt",
        count(distinct m.organization_id)::int as "orgCount",
        count(distinct m.organization_id) filter (where m.role like '%owner%' or m.role like '%admin%')::int as "adminOrgCount",
        string_agg(distinct m.role, ', ' order by m.role) as "roles",
        max(m.created_at) as "lastJoinedAt"
      from users u
      left join members m on m.user_id = u.id
      group by u.id
      order by u.created_at desc
      limit 200
    `)),
    safeAdminQuery(c, 'plans', db.execute(sql`
      with effective_subscriptions as (
        select distinct on (reference_id)
          reference_id,
          case when ended_at is not null then 'free' else plan end as plan,
          status,
          period_end,
          billing_interval,
          ended_at,
          created_at,
          case
            when ended_at is not null then 0
            when plan = 'enterprise' then 4
            when plan = 'scale' then 3
            when plan = 'team' then 2
            when plan = 'pro' then 1
            else 0
          end as plan_rank
        from subscriptions
        where status in ('active', 'trialing', 'canceled')
        order by reference_id, period_end desc nulls last, created_at desc
      ),
      active_plan_grants as (
        select distinct on (org_id)
          org_id,
          plan,
          expires_at,
          case
            when plan = 'enterprise' then 4
            when plan = 'scale' then 3
            when plan = 'team' then 2
            when plan = 'pro' then 1
            else 0
          end as plan_rank
        from admin_entitlement_grants
        where type = 'plan'
          and revoked_at is null
          and starts_at <= now()
          and expires_at > now()
        order by org_id, plan_rank desc, expires_at desc
      )
      select
        case
          when coalesce(apg.plan_rank, -1) > coalesce(es.plan_rank, 0) then apg.plan
          else coalesce(es.plan, 'free')
        end as "plan",
        count(o.id)::int as "organizationCount",
        count(o.id) filter (where es.status in ('active', 'trialing') and es.ended_at is null)::int as "activeSubscriptionCount",
        count(o.id) filter (where es.status is not null and (es.status not in ('active', 'trialing') or es.ended_at is not null))::int as "nonActiveSubscriptionCount",
        coalesce(sum(ur.action_executions), 0)::int as "actionExecutionsThisMonth",
        coalesce(sum(ur.code_executions), 0)::int as "codeExecutionsThisMonth",
        max(es.period_end) as "latestPeriodEnd"
      from organizations o
      left join effective_subscriptions es on es.reference_id = o.id
      left join active_plan_grants apg on apg.org_id = o.id
      left join usage_records ur on ur.org_id = o.id and ur.period_start = ${periodStart}
      group by case
        when coalesce(apg.plan_rank, -1) > coalesce(es.plan_rank, 0) then apg.plan
        else coalesce(es.plan, 'free')
      end
      order by "organizationCount" desc, "plan" asc
    `)),
    safeAdminQuery(c, 'entitlement_grants', db.execute(sql`
      select
        g.id,
        g.org_id as "orgId",
        o.name as "orgName",
        g.type,
        g.plan,
        g.addon_id as "addonId",
        g.quantity,
        g.starts_at as "startsAt",
        g.expires_at as "expiresAt",
        g.reason,
        g.granted_by as "grantedBy",
        gu.email as "grantedByEmail",
        g.revoked_at as "revokedAt",
        g.revoked_by as "revokedBy",
        ru.email as "revokedByEmail",
        g.created_at as "createdAt"
      from admin_entitlement_grants g
      inner join organizations o on o.id = g.org_id
      left join users gu on gu.id = g.granted_by
      left join users ru on ru.id = g.revoked_by
      where g.revoked_at is null and g.starts_at <= now() and g.expires_at > now()
      order by g.expires_at asc, g.created_at desc
      limit 200
    `)),
    safeAdminQuery(c, 'activity', db.execute(sql`
      select
        a.id,
        a.org_id as "orgId",
        o.name as "orgName",
        a.workspace_id as "workspaceId",
        w.name as "workspaceName",
        a.type,
        a.integration_name as "integrationName",
        a.action_name as "actionName",
        a.trigger_name as "triggerName",
        a.resource_id as "resourceId",
        a.status,
        a.duration,
        a.user_id as "userId",
        a.created_at as "createdAt"
      from activity_log a
      left join organizations o on o.id = a.org_id
      left join workspaces w on w.id = a.workspace_id
      order by a.created_at desc
      limit 30
    `)),
    safeAdminQuery(c, 'integrations', db.execute(sql`
      select
        integration_name as "integrationName",
        count(*)::int as "totalConnections",
        count(*) filter (where status = 'ACTIVE' and suspended_at is null and coalesce(suspended, false) = false)::int as "activeConnections",
        count(*) filter (where status <> 'ACTIVE' or suspended_at is not null or suspended = true)::int as "attentionConnections",
        count(distinct org_id)::int as "organizationCount",
        max(last_used_at) as "lastUsedAt",
        max(created_at) as "latestCreatedAt"
      from connections
      group by integration_name
      order by "totalConnections" desc, "integrationName" asc
      limit 12
    `)),
    safeAdminQuery(c, 'mcp', db.execute(sql`
      select
        mode,
        auth_mode as "authMode",
        count(*)::int as "total",
        count(*) filter (where suspended_at is not null or suspended = true)::int as "suspended",
        count(distinct org_id)::int as "organizationCount",
        max(created_at) as "latestCreatedAt"
      from mcp_servers
      group by mode, auth_mode
      order by "total" desc
    `)),
    safeAdminQuery(c, 'api_keys', db.execute(sql`
      select
        count(*)::int as "total",
        count(*) filter (where last_used_at is not null)::int as "used",
        count(*) filter (where last_used_at is null)::int as "neverUsed",
        count(*) filter (where expires_at is not null and expires_at <= now())::int as "expired",
        count(*) filter (where last_used_at is not null and last_used_at >= now() - interval '30 days')::int as "usedLast30d",
        max(last_used_at) as "latestUsedAt",
        max(created_at) as "latestCreatedAt"
      from api_keys
    `)),
    safeAdminQuery(c, 'webhooks', db.execute(sql`
      select
        count(*) filter (where created_at >= now() - interval '7 days')::int as "last7d",
        count(*) filter (where status = 'pending')::int as "pending",
        count(*) filter (where status = 'retrying')::int as "retrying",
        count(*) filter (where status = 'failed' and created_at >= now() - interval '24 hours')::int as "failedLast24h",
        count(*) filter (where status = 'success' and created_at >= now() - interval '24 hours')::int as "successLast24h",
        max(created_at) as "latestCreatedAt",
        max(delivered_at) as "latestDeliveredAt"
      from webhook_deliveries
    `)),
  ])

  const overview = queryRows(overviewResult)[0] ?? {}
  const apiKeyHealth = queryRows(apiKeyResult)[0] ?? {}
  const webhookHealth = queryRows(webhookResult)[0] ?? {}

  return c.json({
    generatedAt: new Date().toISOString(),
    billingEnabled: isBillingEnforced(runtime.config),
    admin,
    adminEmails,
    overview: {
      organizations: numberValue(overview.organizations),
      activeOrganizations30d: numberValue(overview.activeOrganizations30d),
      users: numberValue(overview.users),
      productAdminUsers: numberValue(overview.productAdminUsers),
      memberOnlyUsers: numberValue(overview.memberOnlyUsers),
      members: numberValue(overview.members),
      orgAdminUsers: numberValue(overview.orgAdminUsers),
      activeEntitlementGrants: numberValue(overview.activeEntitlementGrants),
      activePlanGrants: numberValue(overview.activePlanGrants),
      activeAddonGrants: numberValue(overview.activeAddonGrants),
      workspaces: numberValue(overview.workspaces),
      suspendedWorkspaces: numberValue(overview.suspendedWorkspaces),
      activeConnections: numberValue(overview.activeConnections),
      connectionsNeedingAttention: numberValue(overview.connectionsNeedingAttention),
      mcpServers: numberValue(overview.mcpServers),
      codeMcpServers: numberValue(overview.codeMcpServers),
      apiKeys: numberValue(overview.apiKeys),
      triggers: numberValue(overview.triggers),
      endUsers: numberValue(overview.endUsers),
      pendingApprovals: numberValue(overview.pendingApprovals),
      actionExecutionsThisMonth: numberValue(overview.actionExecutionsThisMonth),
      codeExecutionsThisMonth: numberValue(overview.codeExecutionsThisMonth),
      sandboxSecondsThisMonth: numberValue(overview.sandboxSecondsThisMonth),
    },
    organizations: queryRows(orgResult).map(row => ({
      ...row,
      workspaceCount: numberValue(row.workspaceCount),
      suspendedWorkspaceCount: numberValue(row.suspendedWorkspaceCount),
      memberCount: numberValue(row.memberCount),
      adminMemberCount: numberValue(row.adminMemberCount),
      ownerMemberCount: numberValue(row.ownerMemberCount),
      ownerEmails: stringValue(row.ownerEmails),
      adminEmails: stringValue(row.adminEmails),
      activeGrantCount: numberValue(row.activeGrantCount),
      activeAddonGrantCount: numberValue(row.activeAddonGrantCount),
      connectionCount: numberValue(row.connectionCount),
      connectionAttentionCount: numberValue(row.connectionAttentionCount),
      mcpServerCount: numberValue(row.mcpServerCount),
      suspendedMcpServerCount: numberValue(row.suspendedMcpServerCount),
      apiKeyCount: numberValue(row.apiKeyCount),
      endUserCount: numberValue(row.endUserCount),
      triggerCount: numberValue(row.triggerCount),
      pendingApprovalCount: numberValue(row.pendingApprovalCount),
      actionExecutionsThisMonth: numberValue(row.actionExecutionsThisMonth),
      codeExecutionsThisMonth: numberValue(row.codeExecutionsThisMonth),
      planLimits: serializePlanLimitSummary(stringValue(row.plan) ?? 'free'),
    })),
    workspaces: queryRows(workspaceResult).map(row => ({
      ...row,
      integrationCount: numberValue(row.integrationCount),
      connectionCount: numberValue(row.connectionCount),
      connectionAttentionCount: numberValue(row.connectionAttentionCount),
      mcpServerCount: numberValue(row.mcpServerCount),
      triggerCount: numberValue(row.triggerCount),
      endUserCount: numberValue(row.endUserCount),
    })),
    users: queryRows(userResult).map(row => ({
      ...row,
      orgCount: numberValue(row.orgCount),
      adminOrgCount: numberValue(row.adminOrgCount),
      isProductAdmin: isProductAdminEmail(stringValue(row.email), runtime.config),
    })),
    planSummaries: queryRows(planResult).map(row => ({
      ...row,
      organizationCount: numberValue(row.organizationCount),
      activeSubscriptionCount: numberValue(row.activeSubscriptionCount),
      nonActiveSubscriptionCount: numberValue(row.nonActiveSubscriptionCount),
      actionExecutionsThisMonth: numberValue(row.actionExecutionsThisMonth),
      codeExecutionsThisMonth: numberValue(row.codeExecutionsThisMonth),
      limits: serializePlanLimitSummary(stringValue(row.plan) ?? 'free'),
    })),
    entitlementGrants: queryRows(grantResult).map(serializeEntitlementGrant),
    recentActivity: queryRows(activityResult),
    integrationHealth: queryRows(integrationResult).map(row => ({
      ...row,
      totalConnections: numberValue(row.totalConnections),
      activeConnections: numberValue(row.activeConnections),
      attentionConnections: numberValue(row.attentionConnections),
      organizationCount: numberValue(row.organizationCount),
    })),
    mcpHealth: queryRows(mcpResult).map(row => ({
      ...row,
      total: numberValue(row.total),
      suspended: numberValue(row.suspended),
      organizationCount: numberValue(row.organizationCount),
    })),
    apiKeyHealth: {
      total: numberValue(apiKeyHealth.total),
      used: numberValue(apiKeyHealth.used),
      neverUsed: numberValue(apiKeyHealth.neverUsed),
      expired: numberValue(apiKeyHealth.expired),
      usedLast30d: numberValue(apiKeyHealth.usedLast30d),
      latestUsedAt: apiKeyHealth.latestUsedAt ?? null,
      latestCreatedAt: apiKeyHealth.latestCreatedAt ?? null,
    },
    webhookHealth: {
      last7d: numberValue(webhookHealth.last7d),
      pending: numberValue(webhookHealth.pending),
      retrying: numberValue(webhookHealth.retrying),
      failedLast24h: numberValue(webhookHealth.failedLast24h),
      successLast24h: numberValue(webhookHealth.successLast24h),
      latestCreatedAt: webhookHealth.latestCreatedAt ?? null,
      latestDeliveredAt: webhookHealth.latestDeliveredAt ?? null,
    },
  })
})

route.get('/api/internal/admin/vouchers', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const runtime = c.get('runtime')
  const { db } = runtime

  const [metricsResult, voucherResult, redemptionResult] = await Promise.all([
    safeAdminQuery(c, 'voucher_metrics', db.execute(sql`
      select
        (select count(*)::int from voucher_codes) as "totalVouchers",
        (select count(*)::int from voucher_codes
          where revoked_at is null
            and valid_from <= now()
            and (valid_until is null or valid_until > now())
            and (max_redemptions is null or redemption_count < max_redemptions)
        ) as "activeVouchers",
        (select count(*)::int from voucher_codes where revoked_at is not null) as "revokedVouchers",
        (select count(*)::int from voucher_codes where revoked_at is null and valid_from <= now() and valid_until is not null and valid_until <= now()) as "expiredVouchers",
        (select count(*)::int from voucher_codes
          where revoked_at is null
            and valid_from <= now()
            and (valid_until is null or valid_until > now())
            and max_redemptions is not null and redemption_count >= max_redemptions
        ) as "exhaustedVouchers",
        (select count(*)::int from voucher_redemptions) as "totalRedemptions",
        (select count(*)::int from voucher_redemptions where redeemed_at >= now() - interval '7 days') as "redemptions7d",
        (select count(distinct org_id)::int from voucher_redemptions) as "redeemingOrganizations"
    `)),
    safeAdminQuery(c, 'vouchers', db.execute(sql`
      select
        v.id,
        v.code_prefix as "codePrefix",
        v.name,
        v.redemption_mode as "redemptionMode",
        v.type,
        v.plan,
        v.addon_id as "addonId",
        v.quantity,
        v.duration_months as "durationMonths",
        v.valid_from as "validFrom",
        v.valid_until as "validUntil",
        v.max_redemptions as "maxRedemptions",
        v.redemption_count as "redemptionCount",
        v.target_org_id as "targetOrgId",
        target.name as "targetOrgName",
        v.reason,
        v.created_by as "createdBy",
        cu.email as "createdByEmail",
        v.revoked_at as "revokedAt",
        v.revoked_by as "revokedBy",
        ru.email as "revokedByEmail",
        v.created_at as "createdAt",
        v.updated_at as "updatedAt",
        red.last_redeemed_at as "lastRedeemedAt"
      from voucher_codes v
      left join organizations target on target.id = v.target_org_id
      left join users cu on cu.id = v.created_by
      left join users ru on ru.id = v.revoked_by
      left join lateral (
        select max(redeemed_at) as last_redeemed_at
        from voucher_redemptions
        where voucher_id = v.id
      ) red on true
      order by v.created_at desc
      limit 200
    `)),
    safeAdminQuery(c, 'voucher_redemptions', db.execute(sql`
      select
        r.id,
        r.voucher_id as "voucherId",
        v.name as "voucherName",
        v.code_prefix as "codePrefix",
        v.type as "voucherType",
        v.plan,
        v.addon_id as "addonId",
        r.org_id as "orgId",
        o.name as "orgName",
        r.redeemed_by as "redeemedBy",
        u.email as "redeemedByEmail",
        r.grant_id as "grantId",
        r.metadata,
        r.redeemed_at as "redeemedAt"
      from voucher_redemptions r
      inner join voucher_codes v on v.id = r.voucher_id
      inner join organizations o on o.id = r.org_id
      left join users u on u.id = r.redeemed_by
      order by r.redeemed_at desc
      limit 100
    `)),
  ])

  const metrics = queryRows(metricsResult)[0] ?? {}
  return c.json({
    generatedAt: new Date().toISOString(),
    metrics: {
      totalVouchers: numberValue(metrics.totalVouchers),
      activeVouchers: numberValue(metrics.activeVouchers),
      revokedVouchers: numberValue(metrics.revokedVouchers),
      expiredVouchers: numberValue(metrics.expiredVouchers),
      exhaustedVouchers: numberValue(metrics.exhaustedVouchers),
      totalRedemptions: numberValue(metrics.totalRedemptions),
      redemptions7d: numberValue(metrics.redemptions7d),
      redeemingOrganizations: numberValue(metrics.redeemingOrganizations),
    },
    vouchers: queryRows(voucherResult).map(serializeVoucher),
    redemptions: queryRows(redemptionResult).map(serializeVoucherRedemption),
  })
})

route.post('/api/internal/admin/vouchers', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.json()
  const parsed = createVoucherSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const startsAt = parsed.data.validFrom ?? new Date()
  const expiresAt = parsed.data.validUntil ?? null
  if (expiresAt && expiresAt <= startsAt) {
    return errorResponse(c, 400, 'Voucher expiration must be after the start time', 'INVALID_VOUCHER_WINDOW')
  }

  if (parsed.data.targetOrgId) {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, parsed.data.targetOrgId))
      .limit(1)
    if (!org) return errorResponse(c, 404, 'Target organization not found', 'NOT_FOUND')
  }

  const rawCode = parsed.data.code || generateVoucherCode(parsed.data.redemptionMode === 'one_off' ? 'WVZ' : 'PROMO')
  let normalizedCode: string
  let codeHash: string
  try {
    normalizedCode = normalizeVoucherCode(rawCode)
    codeHash = await hashVoucherCode(normalizedCode)
  } catch (error) {
    return errorResponse(c, 400, error instanceof Error ? error.message : 'Invalid voucher code', 'INVALID_VOUCHER_CODE')
  }

  const maxRedemptions = parsed.data.redemptionMode === 'one_off'
    ? 1
    : parsed.data.maxRedemptions ?? null

  let values: typeof voucherCodes.$inferInsert
  if (parsed.data.type === 'plan') {
    values = {
      codeHash,
      codePrefix: voucherCodePrefix(normalizedCode),
      name: parsed.data.name,
      redemptionMode: parsed.data.redemptionMode,
      type: 'plan',
      plan: parsed.data.plan,
      quantity: 1,
      durationMonths: parsed.data.durationMonths,
      validFrom: startsAt,
      validUntil: expiresAt,
      maxRedemptions,
      targetOrgId: parsed.data.targetOrgId || null,
      reason: parsed.data.reason || null,
      createdBy: admin.user.id,
      metadata: { createdFrom: 'admin_dashboard' },
    }
  } else {
    const match = findAddon(parsed.data.addonId)
    if (!match) return errorResponse(c, 400, `Unknown add-on: ${parsed.data.addonId}`, 'INVALID_ADDON')
    values = {
      codeHash,
      codePrefix: voucherCodePrefix(normalizedCode),
      name: parsed.data.name,
      redemptionMode: parsed.data.redemptionMode,
      type: 'addon',
      addonId: match.addon.id,
      quantity: parsed.data.quantity,
      durationMonths: parsed.data.durationMonths,
      validFrom: startsAt,
      validUntil: expiresAt,
      maxRedemptions,
      targetOrgId: parsed.data.targetOrgId || null,
      reason: parsed.data.reason || null,
      createdBy: admin.user.id,
      metadata: { createdFrom: 'admin_dashboard', addonName: match.addon.name, category: match.category },
    }
  }

  let voucher: typeof voucherCodes.$inferSelect
  try {
    ;[voucher] = await db.insert(voucherCodes).values(values).returning()
  } catch (error) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Voucher code already exists', 'VOUCHER_CODE_EXISTS')
    throw error
  }

  const detail = await getVoucherDetail(db, voucher.id)
  const serialized = detail ? serializeVoucher(detail) : serializeVoucher(voucher as unknown as Row)
  c.get('logger')?.info('admin.voucher_created', voucherActivityMetadata(serialized, { createdBy: admin.user.id }))

  if (voucher.targetOrgId) {
    const logPromise = logActivity(db, {
      orgId: voucher.targetOrgId,
      type: 'admin.voucher_created',
      resourceId: voucher.id,
      status: 'success',
      userId: admin.user.id,
      metadata: voucherActivityMetadata(serialized),
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
    else await logPromise
  }

  return c.json({ voucher: serialized, code: normalizedCode }, 201)
})

route.post('/api/internal/admin/vouchers/:voucherId/revoke', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const voucherId = requiredParam(c, 'voucherId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const [existing] = await db
    .select()
    .from(voucherCodes)
    .where(eq(voucherCodes.id, voucherId))
    .limit(1)

  if (!existing) return errorResponse(c, 404, 'Voucher not found', 'NOT_FOUND')
  if (existing.revokedAt) return errorResponse(c, 400, 'Voucher has already been revoked', 'ALREADY_REVOKED')

  const [voucher] = await db
    .update(voucherCodes)
    .set({ revokedAt: new Date(), revokedBy: admin.user.id, updatedAt: new Date() })
    .where(eq(voucherCodes.id, voucherId))
    .returning()

  const detail = await getVoucherDetail(db, voucher.id)
  const serialized = detail ? serializeVoucher(detail) : serializeVoucher(voucher as unknown as Row)
  c.get('logger')?.info('admin.voucher_revoked', voucherActivityMetadata(serialized, { revokedBy: admin.user.id }))

  if (voucher.targetOrgId) {
    const logPromise = logActivity(db, {
      orgId: voucher.targetOrgId,
      type: 'admin.voucher_revoked',
      resourceId: voucher.id,
      status: 'success',
      userId: admin.user.id,
      metadata: voucherActivityMetadata(serialized),
    })
    if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
    else await logPromise
  }

  return c.json({ voucher: serialized })
})

route.post('/api/internal/admin/orgs/:orgId/entitlement-grants', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const orgId = requiredParam(c, 'orgId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime
  const body = await c.req.json()
  const parsed = createEntitlementGrantSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
  if (!org) return errorResponse(c, 404, 'Organization not found', 'NOT_FOUND')

  const startsAt = new Date()
  const expiresAt = addMonths(startsAt, parsed.data.months)
  const reason = parsed.data.reason || null

  let values: typeof adminEntitlementGrants.$inferInsert
  let activityMetadata: Record<string, unknown>

  if (parsed.data.type === 'plan') {
    if (PLAN_HIERARCHY[parsed.data.plan] <= PLAN_HIERARCHY.free) {
      return errorResponse(c, 400, 'Plan grants must use a paid plan. Revoke a grant to return to the underlying subscription or Free.', 'INVALID_PLAN')
    }
    values = {
      orgId,
      type: 'plan',
      plan: parsed.data.plan,
      quantity: 1,
      startsAt,
      expiresAt,
      reason,
      grantedBy: admin.user.id,
    }
    activityMetadata = {
      orgName: org.name,
      grantType: 'plan',
      plan: parsed.data.plan,
      months: parsed.data.months,
      expiresAt: expiresAt.toISOString(),
      reason,
    }
  } else {
    const match = findAddon(parsed.data.addonId)
    if (!match) return errorResponse(c, 400, `Unknown add-on: ${parsed.data.addonId}`, 'INVALID_ADDON')
    values = {
      orgId,
      type: 'addon',
      addonId: match.addon.id,
      quantity: parsed.data.quantity,
      startsAt,
      expiresAt,
      reason,
      grantedBy: admin.user.id,
    }
    activityMetadata = {
      orgName: org.name,
      grantType: 'addon',
      addonId: match.addon.id,
      addonName: match.addon.name,
      category: match.category,
      quantity: parsed.data.quantity,
      amount: addonAmountLabel(match.addon, parsed.data.quantity),
      months: parsed.data.months,
      expiresAt: expiresAt.toISOString(),
      reason,
    }
  }

  const [grant] = await db.insert(adminEntitlementGrants).values(values).returning()
  await Promise.all([
    invalidatePlanCache(cache, orgId),
    cache.delete(`usage:${orgId}`),
  ])

  const logPromise = logActivity(db, {
    orgId,
    type: 'admin.entitlement_granted',
    resourceId: grant.id,
    status: 'success',
    userId: admin.user.id,
    metadata: activityMetadata,
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
  else await logPromise

  const grantDetail = await getEntitlementGrantDetail(db, grant.id)
  return c.json({ grant: grantDetail ? serializeEntitlementGrant(grantDetail) : grant }, 201)
})

route.post('/api/internal/admin/entitlement-grants/:grantId/revoke', async (c: AppContext) => {
  const admin = await requireProductAdminSession(c)
  if (admin instanceof Response) return admin

  const grantId = requiredParam(c, 'grantId')
  const runtime = c.get('runtime')
  const { db, cache } = runtime
  const [existing] = await db
    .select()
    .from(adminEntitlementGrants)
    .where(eq(adminEntitlementGrants.id, grantId))
    .limit(1)

  if (!existing) return errorResponse(c, 404, 'Entitlement grant not found', 'NOT_FOUND')
  if (existing.revokedAt) return errorResponse(c, 400, 'Entitlement grant has already been revoked', 'ALREADY_REVOKED')

  const [grant] = await db
    .update(adminEntitlementGrants)
    .set({ revokedAt: new Date(), revokedBy: admin.user.id })
    .where(eq(adminEntitlementGrants.id, grantId))
    .returning()

  await Promise.all([
    invalidatePlanCache(cache, grant.orgId),
    cache.delete(`usage:${grant.orgId}`),
  ])

  const logPromise = logActivity(db, {
    orgId: grant.orgId,
    type: 'admin.entitlement_revoked',
    resourceId: grant.id,
    status: 'success',
    userId: admin.user.id,
    metadata: {
      grantType: grant.type,
      plan: grant.plan,
      addonId: grant.addonId,
      quantity: grant.quantity,
      expiresAt: grant.expiresAt.toISOString(),
    },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(logPromise)
  else await logPromise

  const grantDetail = await getEntitlementGrantDetail(db, grant.id)
  return c.json({ grant: grantDetail ? serializeEntitlementGrant(grantDetail) : grant })
})

function orgRoleParts(role: string | null | undefined): Set<string> {
  return new Set((role || '').split(',').map(part => part.trim()).filter(Boolean))
}

function canManageOrgSecurity(role: string | null | undefined): boolean {
  const parts = orgRoleParts(role)
  return parts.has('owner') || parts.has('admin')
}

async function requireDashboardOrgAdmin(c: AppContext): Promise<Response | null> {
  const authContext = c.get('authContext')
  if (authContext?.authMethod !== 'session') {
    return errorResponse(c, 403, 'Dashboard session required', 'SESSION_REQUIRED')
  }

  const userId = c.get('userId')
  if (!userId) return errorResponse(c, 401, 'User session required', 'UNAUTHORIZED')

  const orgId = c.get('orgId')
  const { db } = c.get('runtime')
  const [member] = await db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.organizationId, orgId), eq(members.userId, userId)))
    .limit(1)

  if (!member) return errorResponse(c, 403, 'Organization membership required', 'FORBIDDEN')
  if (!canManageOrgSecurity(member.role)) return errorResponse(c, 403, 'Owner or admin role required', 'FORBIDDEN')
  return null
}

async function requireOrgConfigAccess(c: AppContext): Promise<Response | null> {
  const authContext = c.get('authContext')
  if (authContext?.authMethod === 'session') {
    return requireDashboardOrgAdmin(c)
  }

  const scopeCheck = requireOrgScope(authContext)
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  return null
}

function workspaceIdFromFileKey(orgId: string, key: string, explicitWorkspaceId?: string): string | undefined {
  const parts = key.split('/')
  if (parts[0] !== 'storage' || parts[1] !== orgId) return undefined

  const scope = parts[2]
  const candidate = parts[3]
  if (!candidate || candidate === 'global') return undefined

  if (scope === 'workspace' || scope === 'user' || scope === 'temp') return candidate
  if (scope === 'ext' && explicitWorkspaceId && candidate === explicitWorkspaceId) return candidate
  return undefined
}

function fileKeyScope(orgId: string, key: string, explicitWorkspaceId?: string): { workspaceId?: string; endUserId?: string } {
  const parts = key.split('/')
  if (parts[0] !== 'storage' || parts[1] !== orgId) return {}

  const scope = parts[2]
  if (scope === 'user') return { workspaceId: parts[3], endUserId: parts[4] }
  if (scope === 'temp') {
    return {
      workspaceId: parts[3] && parts[3] !== 'global' ? parts[3] : undefined,
      endUserId: parts[4] === 'user' ? parts[5] : undefined,
    }
  }
  if (scope === 'workspace') return { workspaceId: parts[3] }
  if (scope === 'ext' && explicitWorkspaceId && parts[3] === explicitWorkspaceId) return { workspaceId: parts[3] }
  return {}
}

function checkApiKeyFileAccess(authContext: AuthContext | undefined, orgId: string, key: string, explicitWorkspaceId?: string) {
  if (!authContext || authContext.authMethod !== 'api_key') return { allowed: true as const }
  const permissions = authContext.permissions
  if (!permissions || permissions.scope === 'org') return { allowed: true as const }
  if (permissions.scope !== 'workspace') return { allowed: true as const }

  const workspaceId = workspaceIdFromFileKey(orgId, key, explicitWorkspaceId)
  if (explicitWorkspaceId && workspaceId && explicitWorkspaceId !== workspaceId) {
    return { allowed: false as const, error: 'File key does not belong to the requested workspace' }
  }
  return checkWorkspaceAccess(authContext, workspaceId)
}

async function checkMcpFileAccess(c: AppContext, authContext: AuthContext | undefined, orgId: string, key: string, explicitWorkspaceId?: string) {
  if (!authContext || authContext.authMethod !== 'mcp_bearer') return { allowed: true as const }
  if (!authContext.mcpServerId) return { allowed: false as const, error: 'MCP server context required' }

  const runtime = c.get('runtime')
  const [server] = await runtime.db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.id, authContext.mcpServerId), eq(mcpServers.orgId, orgId)))
    .limit(1)

  if (!server || server.suspendedAt) return { allowed: false as const, error: 'MCP server unavailable' }

  const scope = fileKeyScope(orgId, key, explicitWorkspaceId)
  if (server.workspaceId) {
    if (!scope.workspaceId || scope.workspaceId !== server.workspaceId) {
      return { allowed: false as const, error: 'MCP server cannot access files outside its workspace' }
    }
  } else if (scope.workspaceId) {
    return { allowed: false as const, error: 'MCP server cannot access workspace-scoped files' }
  }

  if (server.endUserId) {
    if (scope.endUserId && scope.endUserId !== server.endUserId) {
      return { allowed: false as const, error: 'MCP server cannot access files for another end user' }
    }
  } else if (scope.endUserId) {
    return { allowed: false as const, error: 'MCP server cannot access end-user-scoped files' }
  }

  return { allowed: true as const }
}

function hasStoragePresignConfig(config: RuntimeConfig): config is RuntimeConfig & {
  storageAccessKeyId: string
  storageSecretAccessKey: string
} {
  return Boolean(
    (config.storageEndpoint || config.storageAccountId)
    && config.storageAccessKeyId
    && config.storageSecretAccessKey
  )
}

function proxiedFileUrl(publicUrl: string, key: string, workspaceId?: string | null): string {
  const query = new URLSearchParams({ key, download: '1' })
  if (workspaceId) query.set('workspaceId', workspaceId)
  return `${publicUrl}/api/v1/files?${query.toString()}`
}

function contentDispositionForKey(key: string): string {
  const fileName = sanitizePath(key).split('/').pop() || 'download'
  return `attachment; filename="${fileName.replace(/["\\]/g, '_')}"`
}

// ── Orgs API ──────────────────────────────────────────────────────────

// The canonical compact registry is already loaded by the integration loader.
// Derive no-auth choices once; do not load provider code or full metadata for
// every workspace alias when only a readiness count is needed.
const workspaceOverviewNoAuthOptions = JSON.stringify(Object.entries(INTEGRATION_REGISTRY as Record<string, {
  authType?: string
  authOptions?: Array<{ key: string; type: string }>
}>).flatMap(([name, metadata]): Array<{ integration_name: string; auth_method_key: string | null }> => {
  const options = metadata.authOptions || []
  if (options.length ? options.every(option => option.type === 'NONE') : metadata.authType === 'NONE') {
    return [{ integration_name: name, auth_method_key: null }]
  }
  return options.filter(option => option.type === 'NONE')
    .map(option => ({ integration_name: name, auth_method_key: option.key }))
}))

// Dashboard summary data is independent of the paginated workspace list. Keep
// resource aggregation in one statement instead of issuing two reads per row.
route.get('/api/v1/organizations/workspace-overview', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const result = await c.get('runtime').db.execute(sql`
    with no_auth_options as (
      select * from jsonb_to_recordset(${workspaceOverviewNoAuthOptions}::jsonb)
        as option(integration_name text, auth_method_key text)
    ), workspace_scope as (
      select id from workspaces where org_id = ${orgId}
    ), connection_counts as (
      select c.workspace_id, count(*)::int as total
      from connections c
      inner join workspace_scope w on w.id = c.workspace_id
      where c.org_id = ${orgId} and c.suspended_at is null
      group by c.workspace_id
    ), integration_counts as (
      select wi.workspace_id, count(*)::int as total,
        count(*) filter (
          where wi.connection_strategy in ('fixed', 'per_user_with_fallback')
            and no_auth.integration_name is null and bound.id is null
        )::int as needs_connection
      from workspace_integrations wi
      inner join workspace_scope w on w.id = wi.workspace_id
      left join no_auth_options no_auth on no_auth.integration_name = wi.integration_name
        and (no_auth.auth_method_key is null or no_auth.auth_method_key = wi.auth_method_key)
      left join connections bound on bound.id = wi.connection_id
        and bound.org_id = ${orgId}
        and bound.integration_name = wi.integration_name
        and bound.end_user_id is null
        and ((bound.scope = 'WORKSPACE' and bound.workspace_id = wi.workspace_id)
          or (bound.scope = 'ORGANIZATION' and bound.workspace_id is null))
        and (wi.auth_method_key is null or bound.auth_method_key = wi.auth_method_key)
        and bound.status = 'ACTIVE'
        and bound.suspended_at is null
        and coalesce(bound.suspended, false) = false
      group by wi.workspace_id
    ), server_counts as (
      select m.workspace_id, count(*)::int as total
      from mcp_servers m
      inner join workspace_scope w on w.id = m.workspace_id
      where m.org_id = ${orgId} and m.suspended_at is null
      group by m.workspace_id
    ), trigger_counts as (
      select t.connection_resolve->>'workspaceId' as workspace_id, count(*)::int as total
      from trigger_sources t
      inner join workspace_scope w on w.id::text = t.connection_resolve->>'workspaceId'
      where t.org_id = ${orgId}
      group by t.connection_resolve->>'workspaceId'
    ), partial_counts as (
      select p.workspace_id, count(*)::int as total
      from input_partials p
      inner join workspace_scope w on w.id = p.workspace_id
      where p.org_id = ${orgId}
      group by p.workspace_id
    )
    select w.id as "workspaceId",
      coalesce(c.total, 0)::int as connections,
      coalesce(i.total, 0)::int as integrations,
      coalesce(i.needs_connection, 0)::int as "needsConnection",
      coalesce(m.total, 0)::int as "mcpServers",
      coalesce(t.total, 0)::int as triggers,
      coalesce(p.total, 0)::int as partials
    from workspace_scope w
    left join connection_counts c on c.workspace_id = w.id
    left join integration_counts i on i.workspace_id = w.id
    left join server_counts m on m.workspace_id = w.id
    left join trigger_counts t on t.workspace_id = w.id::text
    left join partial_counts p on p.workspace_id = w.id
  `)
  const summaries = Object.fromEntries(queryRows(result).map(row => [String(row.workspaceId), {
    connections: numberValue(row.connections),
    integrations: numberValue(row.integrations),
    needsConnection: numberValue(row.needsConnection),
    mcpServers: numberValue(row.mcpServers),
    triggers: numberValue(row.triggers),
    partials: numberValue(row.partials),
  }]))
  return c.json({ summaries })
})

route.post('/api/v1/orgs', async (c: AppContext) => {
  const runtime = c.get('runtime')
  const serviceKey = c.req.header('x-service-key')
  if (!serviceKey || !isConfiguredServiceKey(serviceKey, runtime.config)) {
    return errorResponse(c, 401, 'Service key required', 'UNAUTHORIZED')
  }
  const { db } = runtime
  const body = await c.req.json()
  const { name, slug } = body

  if (!name || !slug) return errorResponse(c, 400, 'name and slug required', 'MISSING_FIELDS')

  try {
    const [org] = await db.insert(organizations).values({ id: crypto.randomUUID(), name, slug }).returning()
    return c.json({ org }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Org slug already exists', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/orgs/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')
  const orgId = c.get('orgId')

  if (id !== orgId) return errorResponse(c, 403, 'Cannot access another org', 'FORBIDDEN')

  const [org] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  if (!org) return errorResponse(c, 404, 'Org not found', 'NOT_FOUND')
  return c.json({ org })
})

route.patch('/api/v1/orgs/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')
  const body = await c.req.json()

  if (id !== orgId) return errorResponse(c, 403, 'Cannot update another org', 'FORBIDDEN')

  const updates: Record<string, unknown> = {}
  if (body.name !== undefined) updates.name = body.name
  if (body.slug !== undefined) {
    if (typeof body.slug !== 'string' || body.slug.length === 0 || body.slug.length > 50 || !SLUG_REGEX.test(body.slug)) {
      return errorResponse(c, 400, 'Invalid slug: must be 1-50 lowercase alphanumeric characters and hyphens, starting with a letter or number', 'VALIDATION_ERROR')
    }
    updates.slug = body.slug
  }
  updates.updatedAt = new Date()

  try {
    const [org] = await db.update(organizations).set(updates).where(eq(organizations.id, id)).returning()
    if (!org) return errorResponse(c, 404, 'Org not found', 'NOT_FOUND')
    return c.json({ org })
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Org slug already exists', 'DUPLICATE')
    throw error
  }
})

// ── Files API ──────────────────────────────────────────────────────────

route.get('/api/v1/files', requireOrg, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { config } = runtime
  const key = c.req.query('key')
  const workspaceId = c.req.query('workspaceId')

  if (!key) return errorResponse(c, 400, 'key query parameter required', 'MISSING_KEY')
  if (!key.startsWith(`${orgId}/`) && !key.startsWith(`storage/${orgId}/`)) {
    return errorResponse(c, 403, 'Access denied to this file', 'FORBIDDEN')
  }
  const authContext = c.get('authContext')
  const fileAccess = checkApiKeyFileAccess(authContext, orgId, key, workspaceId)
  if (!fileAccess.allowed) return errorResponse(c, 403, fileAccess.error, 'SCOPE_DENIED')
  const mcpFileAccess = await checkMcpFileAccess(c, authContext, orgId, key, workspaceId)
  if (!mcpFileAccess.allowed) return errorResponse(c, 403, mcpFileAccess.error, 'SCOPE_DENIED')

  try {
    if (hasStoragePresignConfig(config)) {
      const url = await r2PresignedUrl(key, 3600, {
        endpoint: config.storageEndpoint,
        accountId: config.storageAccountId,
        accessKeyId: config.storageAccessKeyId,
        secretAccessKey: config.storageSecretAccessKey,
        bucketName: config.storageBucketName || 'weavz-files',
        region: config.storageRegion,
      })
      if (c.req.query('download') === '1' || c.req.query('redirect') === '1') {
        return c.redirect(url, 302)
      }
      return c.json({ url })
    }

    if (c.req.query('download') !== '1' && c.req.query('redirect') !== '1') {
      return c.json({ url: proxiedFileUrl(config.publicUrl, key, workspaceId) })
    }

    const file = await runtime.storage.get(key)
    if (!file) return errorResponse(c, 404, 'File not found', 'NOT_FOUND')

    return new Response(file, {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(file.byteLength),
        'content-disposition': contentDispositionForKey(key),
        'cache-control': 'private, max-age=300',
      },
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(c, 500, message, 'STORAGE_ERROR')
  }
})

// ── OAuth Apps API ──────────────────────────────────────────────────

route.get('/api/v1/oauth-apps', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const orgApps = await db.select({
    id: oauthApps.id, integrationName: oauthApps.integrationName, displayName: oauthApps.displayName,
    clientId: oauthApps.clientId, authUrl: oauthApps.authUrl, tokenUrl: oauthApps.tokenUrl,
    scope: oauthApps.scope, orgId: oauthApps.orgId, createdAt: oauthApps.createdAt,
  }).from(oauthApps).where(eq(oauthApps.orgId, orgId)).orderBy(desc(oauthApps.createdAt))

  const platformApps = await db.select({
    integrationName: oauthApps.integrationName,
  }).from(oauthApps).where(isNull(oauthApps.orgId)).orderBy(desc(oauthApps.createdAt))

  const platformIntegrationNames = new Set(platformApps.map(a => a.integrationName))

  const enrichedOrgApps = orgApps.map(a => ({
    ...a, isPlatform: false, isOverride: platformIntegrationNames.has(a.integrationName),
  }))

  const quota = await checkResourceQuota(db, runtime.cache, orgId, 'customOAuthApps', undefined, { billingEnabled: isBillingEnforced(runtime.config) })

  return c.json({
    apps: enrichedOrgApps,
    customOAuthApps: {
      current: orgApps.length,
      limit: Number.isFinite(quota.limit) ? quota.limit : null,
      plan: quota.plan,
      canUseTenantApps: quota.limit !== 0,
      canCreateMore: quota.allowed,
    },
  })
})

route.post('/api/v1/oauth-apps', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const body = await c.req.json()
  const parsed = createOAuthAppSchema.safeParse(body)

  if (!parsed.success) {
    return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
  }

  const quota = await checkResourceQuota(db, runtime.cache, orgId, 'customOAuthApps', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'customOAuthApps',
    metricLabel: 'Custom OAuth apps',
    quota,
  })
  if (!quota.allowed) {
    if (quota.limit === 0) {
      return errorResponse(
        c,
        403,
        `Custom OAuth apps require Team plan or above. Current plan: ${quota.plan}. Upgrade to Team to register your own OAuth apps.`,
        'CUSTOM_OAUTH_APP_PLAN_REQUIRED',
        { ...quota, requiredPlan: 'team', billingPath: '/billing' },
      )
    }

    return errorResponse(c, 403, `Custom OAuth app limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan).`, 'QUOTA_EXCEEDED', quota)
  }

  const { integrationName, displayName, clientId, clientSecret, authUrl, tokenUrl, scope, extraParams } = parsed.data
  const integrationAuth = await getIntegrationAuthConfig(integrationName)
  if (!integrationAuth?.type.includes('OAUTH2')) {
    return errorResponse(c, 400, 'OAuth apps can only be registered for OAuth2 integrations', 'INVALID_INTEGRATION')
  }

  const encryptedSecret = await encryptObject(clientSecret, config.encryptionKey)

  try {
    const [oauthApp] = await db.insert(oauthApps).values({
      orgId, integrationName, displayName, clientId, clientSecret: encryptedSecret,
      authUrl, tokenUrl, scope, extraParams,
    }).returning({
      id: oauthApps.id, integrationName: oauthApps.integrationName, displayName: oauthApps.displayName,
      clientId: oauthApps.clientId, authUrl: oauthApps.authUrl, tokenUrl: oauthApps.tokenUrl,
      scope: oauthApps.scope, createdAt: oauthApps.createdAt,
    })
    return c.json({ app: oauthApp }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'An OAuth app with this client ID already exists for this integration', 'DUPLICATE')
    throw error
  }
})

route.delete('/api/v1/oauth-apps/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  const result = await db.delete(oauthApps).where(
    and(eq(oauthApps.id, id), eq(oauthApps.orgId, orgId))
  ).returning({ id: oauthApps.id })

  if (result.length === 0) return errorResponse(c, 404, 'OAuth app not found', 'NOT_FOUND')
  return c.json({ deleted: true, id })
})

// ── Webhook Secrets API ──────────────────────────────────────────────

route.get('/api/v1/webhook-secrets', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const { config } = runtime
  const secrets = await db
    .select({ integrationName: appWebhookSecrets.integrationName, createdAt: appWebhookSecrets.createdAt, updatedAt: appWebhookSecrets.updatedAt })
    .from(appWebhookSecrets)
    .where(eq(appWebhookSecrets.orgId, orgId))

  const secretsWithUrls = secrets.map(s => ({
    ...s,
    webhookUrl: `${config.publicUrl}/api/v1/app-events/${s.integrationName}`,
    orgWebhookUrl: `${config.publicUrl}/api/v1/app-events/${s.integrationName}/${orgId}`,
  }))

  return c.json({ secrets: secretsWithUrls })
})

route.post('/api/v1/webhook-secrets', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, config } = runtime
  const body = await c.req.json()
  const parsed = webhookSecretSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const { integrationName, secret } = parsed.data
  await setWebhookSecret(db, config.encryptionKey, orgId, integrationName, secret)

  return c.json({
    success: true, integrationName,
    webhookUrl: `${config.publicUrl}/api/v1/app-events/${integrationName}`,
    orgWebhookUrl: `${config.publicUrl}/api/v1/app-events/${integrationName}/${orgId}`,
  }, 201)
})

route.delete('/api/v1/webhook-secrets/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const adminCheck = await requireOrgConfigAccess(c)
  if (adminCheck) return adminCheck
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const integrationName = c.req.query('integrationName')

  if (!integrationName) return errorResponse(c, 400, 'integrationName query parameter required', 'MISSING_INTEGRATION_NAME')

  await deleteWebhookSecret(db, orgId, integrationName)
  return c.json({ deleted: true, integrationName })
})

export default route
