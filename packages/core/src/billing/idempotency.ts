/**
 * Webhook idempotency tracking
 * Prevents duplicate processing of Stripe webhook events using ATOMIC operations
 */

import type { Database } from '../db/client'
import { webhookEvents } from '../db/schema'

/**
 * Atomically mark an event as processed using ON CONFLICT DO NOTHING.
 * Returns true if this is the first time processing (insertion succeeded).
 * Returns false if event was already processed (unique constraint hit).
 *
 * This eliminates the race condition in check-then-act pattern where two
 * concurrent webhook deliveries could both pass the existence check and
 * process the same event twice.
 *
 * @param db Database instance
 * @param stripeEventId Stripe event ID (evt_...)
 * @param eventType Event type (e.g., 'invoice.created')
 * @param orgId Organization ID (optional, for filtering)
 * @returns true if event was processed for the first time, false if duplicate
 */
export async function markEventProcessedAtomic(
  db: Database,
  stripeEventId: string,
  eventType: string,
  orgId?: string,
): Promise<boolean> {
  const result = await db
    .insert(webhookEvents)
    .values({
      id: crypto.randomUUID(),
      stripeEventId,
      eventType,
      orgId,
    })
    .onConflictDoNothing() // Silently ignore duplicate inserts
    .returning({ id: webhookEvents.id })

  // If no rows returned, insertion was skipped (already processed)
  return result.length > 0
}
