import { processProductEmails } from './lib/product-emails'
import type { Runtime } from '@weavz/core/providers'
import { organizations, triggerSources } from '@weavz/core/db'
import { eq, and, isNotNull } from 'drizzle-orm'
import { addPollingJob, addRenewalJob } from './lib/queue/queues'
import { cleanupTempFiles } from '@weavz/core/storage'
import { getOrgPlan, getPlanLimits, isBillingEnforced, processSelfServeTrials } from '@weavz/core/billing'
import { deleteExpiredActivityLogs } from '@weavz/core/observability'
import { cleanupExpiredSandboxInstances } from './lib/sandbox/instances'
import { sweepExpiredApprovals } from './lib/approvals/expiry'
import { processPendingRetries } from './lib/webhooks/delivery'

async function cleanupActivityLogsByPlan(runtime: Runtime): Promise<void> {
  if (!isBillingEnforced(runtime.config)) return

  const lastCleanup = await runtime.cache.get('activity-cleanup:lastRun')
  if (lastCleanup && Date.now() - parseInt(lastCleanup) <= 24 * 3600_000) return

  const orgs = await runtime.db
    .select({ id: organizations.id })
    .from(organizations)

  let deletedTotal = 0
  for (const org of orgs) {
    const plan = await getOrgPlan(runtime.db, runtime.cache, org.id)
    const retentionDays = getPlanLimits(plan).activityRetentionDays
    deletedTotal += await deleteExpiredActivityLogs(runtime.db, retentionDays, org.id)
  }

  await runtime.cache.set('activity-cleanup:lastRun', String(Date.now()), 48 * 3600)
  console.log(`[Scheduled] Activity cleanup completed: ${deletedTotal} records deleted`)
}

/**
 * CF Cron Trigger handler — runs every minute.
 *
 * Queries the database for active polling triggers and due renewals,
 * then enqueues jobs to the respective queues.
 */
export async function handleScheduled(
  event: ScheduledEvent,
  runtime: Runtime
): Promise<void> {
  const { db } = runtime

  // Enqueue polling jobs for all active polling triggers
  const pollingSources = await db
    .select()
    .from(triggerSources)
    .where(
      and(
        eq(triggerSources.triggerType, 'POLLING'),
        eq(triggerSources.simulate, false)
      )
    )

  for (const source of pollingSources) {
    const intervalMs = (source.pollingIntervalMinutes || 1) * 60 * 1000
    if (source.lastPolledAt && (Date.now() - source.lastPolledAt.getTime()) < intervalMs) {
      continue // Not due yet
    }
    await addPollingJob(runtime, {
      orgId: source.orgId,
      triggerSourceId: source.id,
      integrationName: source.integrationName,
      triggerName: source.triggerName,
    })
  }

  // Enqueue renewal jobs for triggers with renewal schedules
  const renewalSources = await db
    .select()
    .from(triggerSources)
    .where(
      and(
        isNotNull(triggerSources.renewalCron),
        eq(triggerSources.simulate, false)
      )
    )

  for (const source of renewalSources) {
    await addRenewalJob(runtime, {
      orgId: source.orgId,
      triggerSourceId: source.id,
      integrationName: source.integrationName,
      triggerName: source.triggerName,
    })
  }

  // Also enqueue polling for SCHEDULE type triggers
  const scheduleSources = await db
    .select()
    .from(triggerSources)
    .where(
      and(
        eq(triggerSources.triggerType, 'SCHEDULE'),
        eq(triggerSources.simulate, false)
      )
    )

  for (const source of scheduleSources) {
    await addPollingJob(runtime, {
      orgId: source.orgId,
      triggerSourceId: source.id,
      integrationName: source.integrationName,
      triggerName: source.triggerName,
    })
  }

  // Clean up expired temp files (run hourly, throttled via cache)
  try {
    const lastCleanup = await runtime.cache.get('temp-cleanup:lastRun')
    if (!lastCleanup || Date.now() - parseInt(lastCleanup) > 3600_000) {
      await cleanupTempFiles(runtime)
      await runtime.cache.set('temp-cleanup:lastRun', String(Date.now()), 7200)
    }
  } catch {
    // Non-critical — don't fail the entire scheduled handler
  }

  // Clean up activity logs according to each org's plan retention (run daily)
  try {
    await cleanupActivityLogsByPlan(runtime)
  } catch (error) {
    console.error('[Scheduled] Activity cleanup failed:', error)
    // Non-critical — don't fail trigger scheduling
  }

  // Send plan-trial reminders and move expired trials back to Free (run every 30 minutes)
  try {
    const lastTrialSweep = await runtime.cache.get('billing-trials:lastRun')
    if (!lastTrialSweep || Date.now() - parseInt(lastTrialSweep) > 30 * 60_000) {
      const result = await processSelfServeTrials(runtime)
      await runtime.cache.set('billing-trials:lastRun', String(Date.now()), 60 * 60)
      if (result.reminded || result.expired) {
        console.log(`[Scheduled] Billing trial sweep completed: ${result.reminded} reminded, ${result.expired} expired`)
      }
    }
  } catch (error) {
    console.error('[Scheduled] Billing trial sweep failed:', error)
    // Non-critical — don't fail trigger scheduling
  }

  // Clean up expired sandbox containers (run every 15 minutes, throttled via cache)
  try {
    const lastCleanup = await runtime.cache.get('sandbox-cleanup:lastRun')
    if (!lastCleanup || Date.now() - parseInt(lastCleanup) > 15 * 60_000) {
      const result = await cleanupExpiredSandboxInstances(runtime)
      await runtime.cache.set('sandbox-cleanup:lastRun', String(Date.now()), 30 * 60)
      console.log(`[Scheduled] Sandbox cleanup completed: ${result.destroyed}/${result.checked} destroyed, ${result.failed} failed, ${result.purgedLedgerRows} ledger rows purged`)
    }
  } catch (error) {
    console.error('[Scheduled] Sandbox cleanup failed:', error)
    // Non-critical — don't fail trigger scheduling
  }

  // Expire pending approvals and purge stale approval receipts (run every 5 minutes)
  try {
    const lastCleanup = await runtime.cache.get('approval-cleanup:lastRun')
    if (!lastCleanup || Date.now() - parseInt(lastCleanup) > 5 * 60_000) {
      const result = await sweepExpiredApprovals(runtime)
      await runtime.cache.set('approval-cleanup:lastRun', String(Date.now()), 10 * 60)
      console.log(`[Scheduled] Approval cleanup completed: ${result.expired}/${result.checked} requests expired, ${result.receiptsDeleted} receipts deleted`)
    }
  } catch (error) {
    console.error('[Scheduled] Approval cleanup failed:', error)
    // Non-critical — don't fail trigger scheduling
  }

  // Backup retry sweep for webhook deliveries whose queue retry was lost (run every 5 minutes)
  try {
    const lastCleanup = await runtime.cache.get('webhook-retry-cleanup:lastRun')
    if (!lastCleanup || Date.now() - parseInt(lastCleanup) > 5 * 60_000) {
      await processPendingRetries(runtime)
      await runtime.cache.set('webhook-retry-cleanup:lastRun', String(Date.now()), 10 * 60)
    }
  } catch (error) {
    console.error('[Scheduled] Webhook retry cleanup failed:', error)
    // Non-critical — don't fail trigger scheduling
  }

  // Delivery must never delay polling/renewal/schedule enqueueing.
  try {
    const result = await processProductEmails(runtime)
    if (result.enabled) console.log('[ProductEmail] sweep', JSON.stringify(result))
  } catch { console.error('[ProductEmail] sweep failed; next scheduled run will reconcile') }

}
