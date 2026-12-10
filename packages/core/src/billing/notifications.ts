import { eq } from 'drizzle-orm'
import type { Database } from '../db/client'
import { members, organizations, users } from '../db/schema'
import type { CacheProvider } from '../providers/types'
import { sendEmail } from '../auth/email'
import {
  billingAddonPurchasedEmail,
  billingLimitWarningEmail,
  billingPlanChangedEmail,
  billingPlanPurchasedEmail,
  billingSubscriptionDowngradeEmail,
  billingTrialEndingEmail,
  billingTrialExpiredEmail,
  billingTrialStartedEmail,
} from '../auth/email-templates'

export interface BillingEmailConfig {
  emailProvider?: import('../providers/email').EmailProvider
  emailFrom?: string
  dashboardUrl?: string
  publicUrl?: string
  baseUrl?: string
}

export type BillingLimitMetric =
  | 'actions'
  | 'sandboxSeconds'
  | 'storageBytes'
  | 'kvEntries'
  | 'connections'
  | 'mcpServers'
  | 'workspaces'
  | 'members'
  | 'apiKeys'
  | 'endUsers'
  | 'customOAuthApps'
  | 'emailsPerDay'

interface BillingRecipient {
  email: string
  role: string
}

interface BillingEmailTarget {
  orgName: string | null
  recipients: BillingRecipient[]
}

interface BillingEmailContent {
  subject: string
  html: string
}

const BILLING_EMAIL_DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 90
const BILLING_LIMIT_WARNING_DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 45
const BILLING_LIMIT_WARNING_THRESHOLD = 0.8

export function billingDashboardUrl(config: BillingEmailConfig): string {
  const base = (config.dashboardUrl || config.publicUrl || config.baseUrl || 'https://dashboard.weavz.io').replace(/\/$/, '')
  return `${base}/billing`
}

export function billingCheckoutUrl(config: BillingEmailConfig, planName?: string | null): string {
  const base = (config.dashboardUrl || config.publicUrl || config.baseUrl || 'https://dashboard.weavz.io').replace(/\/$/, '')
  const url = new URL('/billing', base)
  const normalizedPlan = planName?.trim().toLowerCase()
  if (normalizedPlan === 'pro' || normalizedPlan === 'team' || normalizedPlan === 'scale') {
    url.searchParams.set('plan', normalizedPlan)
    url.searchParams.set('interval', 'annual')
    url.searchParams.set('checkout', '1')
  }
  return url.toString()
}

export function shouldSendLimitWarning(current: number, limit: number, threshold = BILLING_LIMIT_WARNING_THRESHOLD): boolean {
  return Number.isFinite(limit) && limit > 0 && current / limit >= threshold
}

export function formatBillingQuantity(metric: BillingLimitMetric, value: number): string {
  if (!Number.isFinite(value)) return 'Unlimited'

  if (metric === 'storageBytes') {
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let size = value
    let unitIndex = 0
    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024
      unitIndex += 1
    }
    const digits = size >= 10 || unitIndex === 0 ? 0 : 1
    return `${size.toLocaleString('en-US', { maximumFractionDigits: digits })} ${units[unitIndex]}`
  }

  if (metric === 'sandboxSeconds') {
    if (value >= 3600) {
      const hours = value / 3600
      return `${hours.toLocaleString('en-US', { maximumFractionDigits: hours >= 10 ? 0 : 1 })} hr`
    }
    if (value >= 60) {
      const minutes = value / 60
      return `${minutes.toLocaleString('en-US', { maximumFractionDigits: minutes >= 10 ? 0 : 1 })} min`
    }
    return `${Math.round(value).toLocaleString('en-US')} sec`
  }

  return Math.round(value).toLocaleString('en-US')
}

async function getBillingEmailTarget(db: Database, orgId: string): Promise<BillingEmailTarget> {
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)

  const memberRows = await db
    .select({
      email: users.email,
      role: members.role,
    })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(eq(members.organizationId, orgId))
    .orderBy(members.createdAt)

  const adminRows = memberRows.filter(row => roleParts(row.role).some(role => role === 'owner' || role === 'admin'))
  const rows = adminRows.length > 0 ? adminRows : memberRows

  const seen = new Set<string>()
  const recipients = rows.flatMap(row => {
    const email = row.email?.trim().toLowerCase()
    if (!email || seen.has(email)) return []
    seen.add(email)
    return [{ email, role: row.role }]
  })

  return { orgName: org?.name ?? null, recipients }
}

function roleParts(role: string | null | undefined): string[] {
  return role ? role.split(',').map(part => part.trim()).filter(Boolean) : []
}

async function claimEmailDedupe(cache: CacheProvider | undefined, dedupeKey: string | undefined, ttlSeconds: number): Promise<boolean> {
  if (!cache || !dedupeKey) return true
  return cache.setNx(`billing-email:${dedupeKey}`, '1', ttlSeconds)
}

async function sendBillingEmailToOrg(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  dedupeKey?: string
  dedupeTtlSeconds?: number
  buildEmail: (target: BillingEmailTarget) => BillingEmailContent
}): Promise<void> {
  const claimed = await claimEmailDedupe(
    params.cache,
    params.dedupeKey,
    params.dedupeTtlSeconds ?? BILLING_EMAIL_DEDUPE_TTL_SECONDS,
  )
  if (!claimed) return

  const target = await getBillingEmailTarget(params.db, params.orgId)
  if (target.recipients.length === 0) {
    console.warn(`[BillingEmail] No billing recipients found for org ${params.orgId}`)
    return
  }

  const email = params.buildEmail(target)
  await Promise.all(target.recipients.map(recipient => sendEmail(params.config.emailProvider, {
    to: recipient.email,
    subject: email.subject,
    html: email.html,
  }, { from: params.config.emailFrom })))
}

export async function sendPlanPurchasedBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  planName: string
  billingInterval?: string | null
  periodEnd?: Date | string | number | null
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingPlanPurchasedEmail({
      orgName,
      planName: params.planName,
      billingInterval: params.billingInterval,
      periodEnd: params.periodEnd,
      dashboardUrl: billingDashboardUrl(params.config),
    }),
  })
}

export async function sendPlanChangedBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  previousPlanName?: string | null
  planName: string
  billingInterval?: string | null
  periodEnd?: Date | string | number | null
  changeType?: 'upgrade' | 'downgrade' | 'changed'
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingPlanChangedEmail({
      orgName,
      previousPlanName: params.previousPlanName,
      planName: params.planName,
      billingInterval: params.billingInterval,
      periodEnd: params.periodEnd,
      dashboardUrl: billingDashboardUrl(params.config),
      changeType: params.changeType,
    }),
  })
}

export async function sendSubscriptionDowngradeBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  currentPlanName?: string | null
  targetPlanName?: string | null
  effectiveAt?: Date | string | number | null
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingSubscriptionDowngradeEmail({
      orgName,
      currentPlanName: params.currentPlanName,
      targetPlanName: params.targetPlanName,
      effectiveAt: params.effectiveAt,
      dashboardUrl: billingDashboardUrl(params.config),
    }),
  })
}

export async function sendAddonPurchasedBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  addonName: string
  quantity: number
  monthlyCost: number
  includedAmount: string
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingAddonPurchasedEmail({
      orgName,
      addonName: params.addonName,
      quantity: params.quantity,
      monthlyCost: params.monthlyCost,
      includedAmount: params.includedAmount,
      dashboardUrl: billingDashboardUrl(params.config),
    }),
  })
}

export async function sendTrialStartedBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  planName: string
  expiresAt?: Date | string | number | null
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingTrialStartedEmail({
      orgName,
      planName: params.planName,
      expiresAt: params.expiresAt,
      dashboardUrl: billingDashboardUrl(params.config),
    }),
  })
}

export async function sendTrialEndingBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  planName: string
  expiresAt?: Date | string | number | null
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingTrialEndingEmail({
      orgName,
      planName: params.planName,
      expiresAt: params.expiresAt,
      checkoutUrl: billingCheckoutUrl(params.config, params.planName),
    }),
  })
}

export async function sendTrialExpiredBillingEmail(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  planName: string
  expiredAt?: Date | string | number | null
  dedupeKey?: string
}): Promise<void> {
  await sendBillingEmailToOrg({
    ...params,
    buildEmail: ({ orgName }) => billingTrialExpiredEmail({
      orgName,
      planName: params.planName,
      expiredAt: params.expiredAt,
      checkoutUrl: billingCheckoutUrl(params.config, params.planName),
    }),
  })
}

export async function maybeSendBillingLimitWarning(params: {
  db: Database
  cache?: CacheProvider
  config: BillingEmailConfig
  orgId: string
  metric: BillingLimitMetric
  metricLabel: string
  current: number
  limit: number
  planName: string
  threshold?: number
}): Promise<boolean> {
  const threshold = params.threshold ?? BILLING_LIMIT_WARNING_THRESHOLD
  if (!shouldSendLimitWarning(params.current, params.limit, threshold)) return false

  const month = new Date().toISOString().slice(0, 7)
  const thresholdPercent = Math.round(threshold * 100)
  const percentUsed = Math.round((params.current / params.limit) * 100)

  await sendBillingEmailToOrg({
    db: params.db,
    cache: params.cache,
    config: params.config,
    orgId: params.orgId,
    dedupeKey: `limit-warning:${params.orgId}:${params.metric}:${month}:${thresholdPercent}`,
    dedupeTtlSeconds: BILLING_LIMIT_WARNING_DEDUPE_TTL_SECONDS,
    buildEmail: ({ orgName }) => billingLimitWarningEmail({
      orgName,
      metricLabel: params.metricLabel,
      current: formatBillingQuantity(params.metric, params.current),
      limit: formatBillingQuantity(params.metric, params.limit),
      percentUsed,
      planName: params.planName,
      dashboardUrl: billingDashboardUrl(params.config),
    }),
  })

  return true
}
