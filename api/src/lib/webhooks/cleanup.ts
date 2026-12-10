/**
 * Webhook Delivery Cleanup
 *
 * Removes old webhook delivery records to prevent database bloat.
 * Should be run periodically (e.g., daily via cron).
 */

import type { Database } from '@weavz/core/db'
import { webhookDeliveries, webhookEvents } from '@weavz/core/db'
import { lt } from 'drizzle-orm'
import { WEBHOOK_EVENT_RETENTION_DAYS } from '@weavz/core/billing'

/**
 * Clean up old webhook delivery records
 *
 * Deletes delivery records older than the retention period (default: 30 days).
 * Keeps recent records for debugging and monitoring.
 *
 * @param db Database instance
 * @param retentionDays Number of days to retain records (default: 30)
 * @returns Number of records deleted
 */
export async function cleanupOldWebhookDeliveries(
  db: Database,
  retentionDays: number = WEBHOOK_EVENT_RETENTION_DAYS,
): Promise<number> {
  const cutoffDate = new Date()
  cutoffDate.setDate(cutoffDate.getDate() - retentionDays)

  console.log(`[Webhook Cleanup] Deleting delivery records older than ${cutoffDate.toISOString()}`)

  const result = await db
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.createdAt, cutoffDate))
    .returning({ id: webhookDeliveries.id })

  const deletedCount = result.length
  console.log(`[Webhook Cleanup] Deleted ${deletedCount} old webhook delivery records`)

  return deletedCount
}

/**
 * Clean up old webhook event idempotency records
 *
 * Deletes idempotency records older than the retention period (default: 30 days).
 * These are Stripe webhook event records used for duplicate detection.
 *
 * @param db Database instance
 * @param retentionDays Number of days to retain records (default: 30)
 * @returns Number of records deleted
 */
export async function cleanupOldWebhookEvents(
  db: Database,
  retentionDays: number = WEBHOOK_EVENT_RETENTION_DAYS,
): Promise<number> {
  const cutoffDate = new Date()
  cutoffDate.setDate(cutoffDate.getDate() - retentionDays)

  console.log(`[Webhook Cleanup] Deleting event records older than ${cutoffDate.toISOString()}`)

  const result = await db
    .delete(webhookEvents)
    .where(lt(webhookEvents.processedAt, cutoffDate))
    .returning({ id: webhookEvents.id })

  const deletedCount = result.length
  console.log(`[Webhook Cleanup] Deleted ${deletedCount} old webhook event records`)

  return deletedCount
}

/**
 * Run all webhook cleanup tasks
 *
 * This is a convenience function to run all webhook-related cleanup in one call.
 * Suitable for cron jobs or scheduled tasks.
 *
 * @param db Database instance
 * @returns Summary of cleanup results
 */
export async function runWebhookCleanup(db: Database): Promise<{
  deliveriesDeleted: number
  eventsDeleted: number
}> {
  console.log('[Webhook Cleanup] Starting cleanup job')

  const [deliveriesDeleted, eventsDeleted] = await Promise.all([
    cleanupOldWebhookDeliveries(db),
    cleanupOldWebhookEvents(db),
  ])

  console.log('[Webhook Cleanup] Cleanup completed:', {
    deliveriesDeleted,
    eventsDeleted,
  })

  return { deliveriesDeleted, eventsDeleted }
}
