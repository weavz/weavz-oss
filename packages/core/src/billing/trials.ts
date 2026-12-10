import { and, desc, eq, gt, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { activityLog, adminEntitlementGrants, subscriptions, users } from '../db/schema'
import type { Runtime } from '../providers/types'
import { logActivity } from '../observability'
import { reactivateSuspendedResources, suspendOverLimitResources } from './suspension'
import { getOrgPlan, invalidatePlanCache, PLAN_HIERARCHY, type PlanName } from './plans'
import { isSelfServePaidPlan } from './catalog'
import {
  sendTrialEndingBillingEmail,
  sendTrialExpiredBillingEmail,
} from './notifications'

export const SELF_SERVE_TRIAL_DAYS = 7
export const SELF_SERVE_TRIAL_REMINDER_DAYS = 2
export const SELF_SERVE_TRIAL_SIGNUP_WINDOW_HOURS = 24
export const SELF_SERVE_TRIAL_REASON = 'self_serve_plan_trial'

export type SelfServeTrialPlan = Extract<PlanName, 'pro' | 'team' | 'scale'>
export type SelfServeTrialStatus = 'created' | 'active' | 'upgraded'

export class TrialError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message)
    this.name = 'TrialError'
  }
}

export interface SelfServeTrialInfo {
  id: string
  plan: SelfServeTrialPlan
  startsAt: Date
  expiresAt: Date
  days: number
}

export interface StartSelfServeTrialResult {
  status: SelfServeTrialStatus
  trial: SelfServeTrialInfo
}

function hashCode(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i += 1) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i)
    hash &= hash
  }
  return Math.abs(hash)
}

// Persisted trials include legacy Scale grants; new trials use isSelfServePaidPlan.
export function isSelfServeTrialPlan(plan: string | null | undefined): plan is SelfServeTrialPlan {
  return plan === 'pro' || plan === 'team' || plan === 'scale'
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000)
}

function trialInfoFromGrant(grant: {
  id: string
  plan: string | null
  startsAt: Date
  expiresAt: Date
}): SelfServeTrialInfo {
  if (!isSelfServeTrialPlan(grant.plan)) {
    throw new TrialError('INVALID_TRIAL_PLAN', 'Trial grant is not attached to a self-serve plan.', 500)
  }
  return {
    id: grant.id,
    plan: grant.plan,
    startsAt: grant.startsAt,
    expiresAt: grant.expiresAt,
    days: SELF_SERVE_TRIAL_DAYS,
  }
}

async function hasActivityMarker(db: Database, orgId: string, type: string, resourceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: activityLog.id })
    .from(activityLog)
    .where(and(
      eq(activityLog.orgId, orgId),
      eq(activityLog.type, type),
      eq(activityLog.resourceId, resourceId),
    ))
    .limit(1)
  return !!row
}

async function hasActivePaidSubscription(db: Database, orgId: string): Promise<boolean> {
  const [subscription] = await db
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(and(
      eq(subscriptions.referenceId, orgId),
      inArray(subscriptions.status, ['active', 'trialing', 'canceled']),
      isNull(subscriptions.endedAt),
    ))
    .limit(1)

  return !!subscription?.plan && subscription.plan !== 'free'
}

export async function getActiveSelfServeTrial(db: Database, orgId: string): Promise<SelfServeTrialInfo | null> {
  const now = new Date()
  const [grant] = await db
    .select({
      id: adminEntitlementGrants.id,
      plan: adminEntitlementGrants.plan,
      startsAt: adminEntitlementGrants.startsAt,
      expiresAt: adminEntitlementGrants.expiresAt,
    })
    .from(adminEntitlementGrants)
    .where(and(
      eq(adminEntitlementGrants.orgId, orgId),
      eq(adminEntitlementGrants.type, 'plan'),
      eq(adminEntitlementGrants.reason, SELF_SERVE_TRIAL_REASON),
      isNull(adminEntitlementGrants.revokedAt),
      lte(adminEntitlementGrants.startsAt, now),
      gt(adminEntitlementGrants.expiresAt, now),
    ))
    .orderBy(desc(adminEntitlementGrants.expiresAt))
    .limit(1)

  return grant ? trialInfoFromGrant(grant) : null
}

export async function startSelfServeTrial(params: {
  db: Database
  cache: Runtime['cache']
  orgId: string
  userId: string
  plan: string
}): Promise<StartSelfServeTrialResult> {
  if (!isSelfServePaidPlan(params.plan)) {
    throw new TrialError('INVALID_TRIAL_PLAN', 'Choose Pro or Team for a trial. Talk to our team about higher-volume plans.')
  }

  const requestedPlan = params.plan
  const lockKey = hashCode(`self-serve-trial:${params.orgId}`)
  const result = await params.db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey})`)

    const now = new Date()
    const selfServeTrials = await tx
      .select()
      .from(adminEntitlementGrants)
      .where(and(
        eq(adminEntitlementGrants.orgId, params.orgId),
        eq(adminEntitlementGrants.type, 'plan'),
        eq(adminEntitlementGrants.reason, SELF_SERVE_TRIAL_REASON),
      ))
      .orderBy(desc(adminEntitlementGrants.createdAt))

    const activeTrial = selfServeTrials.find(grant =>
      !grant.revokedAt && grant.startsAt <= now && grant.expiresAt > now && isSelfServeTrialPlan(grant.plan)
    )

    if (activeTrial) {
      const activePlan = activeTrial.plan as SelfServeTrialPlan
      if (PLAN_HIERARCHY[activePlan] >= PLAN_HIERARCHY[requestedPlan]) {
        return { status: 'active' as const, trial: trialInfoFromGrant(activeTrial) }
      }

      const [grant] = await tx
        .update(adminEntitlementGrants)
        .set({
          plan: requestedPlan,
        })
        .where(eq(adminEntitlementGrants.id, activeTrial.id))
        .returning()
      return { status: 'upgraded' as const, trial: trialInfoFromGrant(grant) }
    }

    if (selfServeTrials.length > 0) {
      throw new TrialError('TRIAL_ALREADY_USED', 'This organization has already used its plan trial.', 409)
    }

    const [previousUserTrial] = await tx
      .select({ id: adminEntitlementGrants.id })
      .from(adminEntitlementGrants)
      .where(and(
        eq(adminEntitlementGrants.type, 'plan'),
        eq(adminEntitlementGrants.reason, SELF_SERVE_TRIAL_REASON),
        eq(adminEntitlementGrants.grantedBy, params.userId),
      ))
      .limit(1)

    if (previousUserTrial) {
      throw new TrialError('USER_TRIAL_ALREADY_USED', 'This user has already used a plan trial.', 409)
    }

    const [user] = await tx
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1)

    const signupCutoff = new Date(now.getTime() - SELF_SERVE_TRIAL_SIGNUP_WINDOW_HOURS * 60 * 60 * 1000)
    if (!user?.createdAt || user.createdAt < signupCutoff) {
      throw new TrialError(
        'TRIAL_REQUIRES_NEW_SIGNUP',
        'Plan trials are available during new account setup. Choose a plan from billing to continue.',
        409,
      )
    }

    const currentPlan = await getOrgPlan(params.db, params.cache, params.orgId)
    if (PLAN_HIERARCHY[currentPlan] >= PLAN_HIERARCHY[requestedPlan]) {
      throw new TrialError(
        'PLAN_ALREADY_ACTIVE',
        `This organization already has ${currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)} or higher access.`,
        409,
      )
    }

    const [activeSubscription] = await tx
      .select({ id: subscriptions.id, plan: subscriptions.plan })
      .from(subscriptions)
      .where(and(
        eq(subscriptions.referenceId, params.orgId),
        inArray(subscriptions.status, ['active', 'trialing', 'canceled']),
        isNull(subscriptions.endedAt),
      ))
      .limit(1)

    if (activeSubscription?.plan && activeSubscription.plan !== 'free') {
      throw new TrialError('SUBSCRIPTION_ACTIVE', 'This organization already has an active paid subscription.', 409)
    }

    const [grant] = await tx
      .insert(adminEntitlementGrants)
      .values({
        orgId: params.orgId,
        type: 'plan',
        plan: requestedPlan,
        quantity: 1,
        startsAt: now,
        expiresAt: addDays(now, SELF_SERVE_TRIAL_DAYS),
        reason: SELF_SERVE_TRIAL_REASON,
        grantedBy: params.userId,
      })
      .returning()

    return { status: 'created' as const, trial: trialInfoFromGrant(grant) }
  })

  await invalidatePlanCache(params.cache, params.orgId)
  await reactivateSuspendedResources(params.db, params.orgId)
  return result
}

export async function processSelfServeTrials(runtime: Runtime): Promise<{
  reminded: number
  expired: number
}> {
  const { db, cache } = runtime
  const now = new Date()
  const reminderCutoff = addDays(now, SELF_SERVE_TRIAL_REMINDER_DAYS)
  let reminded = 0
  let expired = 0

  const endingTrials = await db
    .select()
    .from(adminEntitlementGrants)
    .where(and(
      eq(adminEntitlementGrants.type, 'plan'),
      eq(adminEntitlementGrants.reason, SELF_SERVE_TRIAL_REASON),
      isNull(adminEntitlementGrants.revokedAt),
      gt(adminEntitlementGrants.expiresAt, now),
      lte(adminEntitlementGrants.expiresAt, reminderCutoff),
    ))

  for (const grant of endingTrials) {
    if (!isSelfServeTrialPlan(grant.plan)) continue
    if (await hasActivityMarker(db, grant.orgId, 'billing.trial.reminder_sent', grant.id)) continue
    if (await hasActivePaidSubscription(db, grant.orgId)) continue

    await sendTrialEndingBillingEmail({
      db,
      cache,
      config: runtime.config,
      orgId: grant.orgId,
      planName: grant.plan,
      expiresAt: grant.expiresAt,
      dedupeKey: `trial-ending:${grant.id}:${grant.expiresAt.toISOString()}`,
    })
    await logActivity(db, {
      orgId: grant.orgId,
      type: 'billing.trial.reminder_sent',
      resourceId: grant.id,
      status: 'success',
      metadata: {
        plan: grant.plan,
        expiresAt: grant.expiresAt.toISOString(),
      },
    })
    reminded += 1
  }

  const expiredTrials = await db
    .select()
    .from(adminEntitlementGrants)
    .where(and(
      eq(adminEntitlementGrants.type, 'plan'),
      eq(adminEntitlementGrants.reason, SELF_SERVE_TRIAL_REASON),
      lte(adminEntitlementGrants.expiresAt, now),
      or(
        isNull(adminEntitlementGrants.revokedAt),
        gte(adminEntitlementGrants.revokedAt, adminEntitlementGrants.expiresAt),
      ),
    ))

  for (const grant of expiredTrials) {
    if (!isSelfServeTrialPlan(grant.plan)) continue
    if (await hasActivityMarker(db, grant.orgId, 'billing.trial.expired', grant.id)) continue

    if (!grant.revokedAt) {
      await db
        .update(adminEntitlementGrants)
        .set({ revokedAt: now })
        .where(eq(adminEntitlementGrants.id, grant.id))
    }

    await invalidatePlanCache(cache, grant.orgId)
    const currentPlan = await getOrgPlan(db, cache, grant.orgId)
    let suspended: Awaited<ReturnType<typeof suspendOverLimitResources>> | null = null

    if (currentPlan === 'free') {
      suspended = await suspendOverLimitResources(db, grant.orgId, 'free')
      await sendTrialExpiredBillingEmail({
        db,
        cache,
        config: runtime.config,
        orgId: grant.orgId,
        planName: grant.plan,
        expiredAt: grant.expiresAt,
        dedupeKey: `trial-expired:${grant.id}:${grant.expiresAt.toISOString()}`,
      })
    }

    await logActivity(db, {
      orgId: grant.orgId,
      type: 'billing.trial.expired',
      resourceId: grant.id,
      status: 'success',
      metadata: {
        plan: grant.plan,
        expiredAt: grant.expiresAt.toISOString(),
        downgradedToFree: currentPlan === 'free',
        currentPlan,
        suspended,
      },
    })
    expired += 1
  }

  return { reminded, expired }
}
