/**
 * Webhook Scheduled Tasks
 *
 * Periodic tasks for webhook delivery system:
 * - Process pending retries (every 1 minute)
 * - Cleanup old records (daily)
 */

import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { processPendingRetries } from './delivery'
import { runWebhookCleanup } from './cleanup'

/**
 * Process pending webhook retries
 *
 * Should be called every 1-5 minutes to catch retries that were lost
 * due to server restart or process failure.
 *
 * @param db Database instance
 */
export async function processWebhookRetries(runtime: Runtime): Promise<void> {
  try {
    console.log('[Webhook Scheduler] Processing pending retries')
    await processPendingRetries(runtime)
  } catch (error) {
    console.error('[Webhook Scheduler] Error processing retries:', error)
  }
}

/**
 * Clean up old webhook records
 *
 * Should be called daily to remove old delivery and event records.
 *
 * @param db Database instance
 */
export async function cleanupWebhookRecords(db: Database): Promise<void> {
  try {
    console.log('[Webhook Scheduler] Running cleanup')
    await runWebhookCleanup(db)
  } catch (error) {
    console.error('[Webhook Scheduler] Error running cleanup:', error)
  }
}

/**
 * Run all webhook maintenance tasks
 *
 * Convenience function to run both retries and cleanup.
 * Can be called from a cron job or API endpoint.
 *
 * @param db Database instance
 */
export async function runWebhookMaintenance(runtime: Runtime): Promise<{
  retriesProcessed: boolean
  cleanupCompleted: boolean
}> {
  const results = {
    retriesProcessed: false,
    cleanupCompleted: false,
  }

  try {
    await processWebhookRetries(runtime)
    results.retriesProcessed = true
  } catch (err) {
    console.error('[Webhook Maintenance] Retry processing failed:', err)
  }

  try {
    await cleanupWebhookRecords(runtime.db)
    results.cleanupCompleted = true
  } catch (err) {
    console.error('[Webhook Maintenance] Cleanup failed:', err)
  }

  return results
}
