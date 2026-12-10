/**
 * Internal Webhook Management Routes
 *
 * These routes are for system administration and cron jobs.
 * NOT exposed to customers.
 */

import { Hono } from 'hono'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requiredParam } from './_helpers'
import { runWebhookMaintenance } from '../lib/webhooks/scheduler'
import { getDeliveryHistory, getDeliveryStats } from '../lib/webhooks/delivery'

const route = new Hono<AppBindings>()

// ── Webhook Maintenance (Cron Job) ──────────────────────────────────────
/**
 * Run webhook maintenance tasks
 *
 * This endpoint should be called periodically by a cron job or scheduler:
 * - Every 1-5 minutes for retry processing
 * - Daily for cleanup
 *
 * Example cron setup:
 * - Cloudflare Workers: Use Cron Triggers
 * - Node.js: Use node-cron or system cron
 *
 * curl -X POST http://localhost:3000/api/internal/webhooks/maintenance \
 *   -H "X-Service-Key: <service-key>"
 */
route.post('/api/internal/webhooks/maintenance', async (c: AppContext) => {
  // Service key auth only (internal endpoint)
  const authContext = c.get('authContext')
  if (authContext?.authMethod !== 'service_key') {
    return errorResponse(c, 403, 'Service key required for internal endpoints', 'FORBIDDEN')
  }

  const runtime = c.get('runtime')

  try {
    const results = await runWebhookMaintenance(runtime)
    return c.json({
      success: true,
      results,
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    console.error('[Webhooks Internal] Maintenance failed:', err)
    return errorResponse(c, 500, 'Webhook maintenance failed', 'MAINTENANCE_ERROR')
  }
})

// ── Webhook Delivery History (Debug) ────────────────────────────────────
/**
 * Get webhook delivery history for a trigger source
 *
 * Useful for debugging webhook delivery failures.
 * Service key auth required (internal tool).
 */
route.get('/api/internal/webhooks/deliveries/:triggerSourceId', async (c: AppContext) => {
  // Service key auth only
  const authContext = c.get('authContext')
  if (authContext?.authMethod !== 'service_key') {
    return errorResponse(c, 403, 'Service key required for internal endpoints', 'FORBIDDEN')
  }

  const triggerSourceId = requiredParam(c, 'triggerSourceId')
  const limit = Number(c.req.query('limit')) || 50
  const { db } = c.get('runtime')

  try {
    const history = await getDeliveryHistory(db, triggerSourceId, limit)
    return c.json({ deliveries: history, total: history.length })
  } catch (err) {
    console.error('[Webhooks Internal] Failed to fetch delivery history:', err)
    return errorResponse(c, 500, 'Failed to fetch delivery history', 'QUERY_ERROR')
  }
})

// ── Webhook Delivery Stats (Debug) ──────────────────────────────────────
/**
 * Get webhook delivery statistics for an organization
 *
 * Shows success/failure rates for debugging.
 * Service key auth required (internal tool).
 */
route.get('/api/internal/webhooks/stats/:orgId', async (c: AppContext) => {
  // Service key auth only
  const authContext = c.get('authContext')
  if (authContext?.authMethod !== 'service_key') {
    return errorResponse(c, 403, 'Service key required for internal endpoints', 'FORBIDDEN')
  }

  const orgId = requiredParam(c, 'orgId')
  const { db } = c.get('runtime')

  try {
    const stats = await getDeliveryStats(db, orgId)
    return c.json({ orgId, stats })
  } catch (err) {
    console.error('[Webhooks Internal] Failed to fetch delivery stats:', err)
    return errorResponse(c, 500, 'Failed to fetch delivery stats', 'QUERY_ERROR')
  }
})

export default route
