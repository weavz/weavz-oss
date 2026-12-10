import type { Database } from '../db/client'
import { organizations, subscriptions, addonSubscriptions } from '../db/schema'
import { eq, and, inArray, isNotNull } from 'drizzle-orm'
import type { PlanName } from './plans'
import { getStripeClient } from './stripe-client'

export async function handleInvoiceCreated(
  db: Database,
  stripeSecretKey: string | undefined,
  invoice: any,
): Promise<void> {
  const stripeCustomerId = invoice.customer as string
  const invoiceId = invoice.id as string
  if (!stripeCustomerId || !invoiceId) return

  // Find org by Stripe customer ID
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, stripeCustomerId))
    .limit(1)
  if (!org) return

  // Find subscription to get plan name
  const [sub] = await db
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.referenceId, org.id),
        inArray(subscriptions.status, ['active', 'trialing']),
      ),
    )
    .limit(1)
  if (!sub) return

  const plan = (sub.plan?.toLowerCase() as PlanName) || 'free'
  if (plan === 'free') return

  const stripe = getStripeClient({ stripeSecretKey })
  if (!stripe) return

  // Delete canceled add-on rows once the next subscription cycle starts. Current
  // code removes the Stripe item at cancellation time; this cleanup also handles
  // older rows that were marked canceled before that behavior existed.
  const canceledAddons = await db
    .select()
    .from(addonSubscriptions)
    .where(
      and(
        eq(addonSubscriptions.orgId, org.id),
        isNotNull(addonSubscriptions.canceledAt),
      ),
    )

  if (canceledAddons.length > 0) {
    console.log(`[Invoice] Deleting ${canceledAddons.length} canceled add-on(s) for org ${org.id}`)
    for (const addon of canceledAddons) {
      try {
        await stripe.subscriptionItems.del(addon.stripeSubscriptionItemId, {
          proration_behavior: 'none', // No credits issued
        })
        await db
          .delete(addonSubscriptions)
          .where(eq(addonSubscriptions.id, addon.id))
        console.log(`[Invoice] Deleted addon subscription item ${addon.stripeSubscriptionItemId}`)
      } catch (err) {
        const missing = (err as { code?: string; statusCode?: number })?.code === 'resource_missing'
          || (err as { code?: string; statusCode?: number })?.statusCode === 404
        if (missing) {
          await db
            .delete(addonSubscriptions)
            .where(eq(addonSubscriptions.id, addon.id))
          console.log(`[Invoice] Removed canceled addon row ${addon.id}; Stripe item was already gone`)
          continue
        }
        console.error(`[Invoice] Failed to delete addon ${addon.id}:`, err)
        // Continue with other addons even if one fails
      }
    }
  }
}
