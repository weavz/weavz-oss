/**
 * Webhook Delivery System
 *
 * Handles reliable delivery of customer webhooks with:
 * - Persistent tracking in webhook_deliveries table
 * - Automatic retry with exponential backoff (3 attempts max)
 * - Detailed error logging and HTTP status tracking
 * - Timeout protection (30s per attempt)
 * - CF Workers compatible (uses queue for retries, not setTimeout)
 */

import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { webhookDeliveries } from '@weavz/core/db'
import { eq, and, lt } from 'drizzle-orm'
import { buildWebhookSignatureHeader } from '@weavz/core/crypto'
import {
  WEBHOOK_MAX_RETRY_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS,
  WEBHOOK_DELIVERY_TIMEOUT_MS,
} from '@weavz/core/billing'
import { QUEUE_NAMES, type QueueObservabilityMetadata } from '../queue/queues'
import { createObservabilityContext } from '@weavz/core/observability'
import {
  observabilityContextFromPayload,
  observabilityPayload,
  outboundHeaderRecordWithObservability,
} from '../observability/propagation'
import { recordOperationSpan } from '../observability/spans'

/**
 * Delivery status enum
 */
export type DeliveryStatus = 'pending' | 'success' | 'failed' | 'retrying'

export interface WebhookSigningOptions {
  secretName?: string
  secret?: string
}

function safeWebhookTarget(callbackUrl: string): string {
  try {
    const url = new URL(callbackUrl)
    return `${url.origin}${url.pathname}`
  } catch {
    return '[invalid-url]'
  }
}

/**
 * Create a new webhook delivery record and attempt first delivery
 *
 * @param runtime Runtime instance (for queue access)
 * @param params Delivery parameters
 * @returns Object containing delivery ID and the delivery promise (for ctx.waitUntil wrapping)
 */
export async function createWebhookDelivery(
  runtime: Runtime,
  params: {
    orgId: string
    triggerSourceId?: string
    resourceType?: string
    resourceId?: string
    callbackUrl: string
    eventType: string
    payload: unknown
    headers?: Record<string, string>
    signing?: WebhookSigningOptions
    observability?: QueueObservabilityMetadata
  },
): Promise<{ deliveryId: string; deliveryPromise: Promise<void> }> {
  const deliveryId = crypto.randomUUID()
  const db = runtime.db
  const resourceType = params.resourceType || 'trigger_source'
  const resourceId = params.resourceId || params.triggerSourceId || deliveryId
  const triggerSourceId = params.triggerSourceId || resourceId

  // Create delivery record
  await db.insert(webhookDeliveries).values({
    id: deliveryId,
    orgId: params.orgId,
    triggerSourceId,
    resourceType,
    resourceId,
    callbackUrl: params.callbackUrl,
    eventType: params.eventType,
    payload: params.payload as object,
    headers: params.headers || {},
    observability: params.observability || null,
    signingSecretName: params.signing?.secretName || null,
    attempt: 1,
    status: 'pending',
  })

  // Attempt delivery immediately and return the promise
  const deliveryPromise = deliverWebhook(
    runtime,
    deliveryId,
    params.callbackUrl,
    params.eventType,
    params.payload,
    params.headers,
    1,
    params.observability,
    params.signing,
  ).catch((err) => {
    console.error(`[Webhook Delivery] Initial delivery failed for ${deliveryId}:`, err)
  })

  return { deliveryId, deliveryPromise }
}

/**
 * Deliver a webhook to the target URL
 *
 * @param runtime Runtime instance (for queue access in CF Workers)
 * @param deliveryId Delivery record ID
 * @param callbackUrl Target webhook URL
 * @param eventType Event type identifier
 * @param payload Webhook payload
 * @param headers Optional custom headers
 * @param attempt Current attempt number (1-3)
 */
export async function deliverWebhook(
  runtime: Runtime,
  deliveryId: string,
  callbackUrl: string,
  eventType: string,
  payload: unknown,
  headers?: Record<string, string>,
  attempt: number = 1,
  observability?: QueueObservabilityMetadata,
  signing?: WebhookSigningOptions,
): Promise<void> {
  const db = runtime.db
  const spanContext = observabilityContextFromPayload(observability) || createObservabilityContext(undefined, true)
  const retryObservability = observability || observabilityPayload(spanContext)
  const callbackTarget = safeWebhookTarget(callbackUrl)
  const startTime = Date.now()
  let responseStatus: number | undefined
  console.log(`[Webhook Delivery] Attempting delivery ${deliveryId} (attempt ${attempt}/${WEBHOOK_MAX_RETRY_ATTEMPTS})`)

  try {
    // Set up timeout controller
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_DELIVERY_TIMEOUT_MS)

    const body = JSON.stringify(payload)
    const timestamp = Math.floor(Date.now() / 1000)
    const signingSecret = signing?.secret || (signing?.secretName ? runtime.config.signingSecrets?.[signing.secretName] : undefined)
    const signatureHeaders: Record<string, string> = signingSecret
      ? {
        'X-Weavz-Timestamp': String(timestamp),
        'X-Weavz-Signature': await buildWebhookSignatureHeader(signingSecret, timestamp, body),
      }
      : {}

    // Attempt HTTP delivery
    const response = await fetch(callbackUrl, {
      method: 'POST',
      headers: {
        ...outboundHeaderRecordWithObservability(headers, spanContext),
        ...signatureHeaders,
        'Content-Type': 'application/json',
        'User-Agent': 'Weavz-Webhooks/1.0',
        'X-Weavz-Event': eventType,
        'X-Weavz-Delivery': deliveryId,
        'X-Weavz-Attempt': String(attempt),
      },
      body,
      signal: controller.signal,
    })

    clearTimeout(timeoutId)
    responseStatus = response.status

    // Success: 2xx status
    if (response.ok) {
      await db
        .update(webhookDeliveries)
        .set({
          status: 'success',
          httpStatus: response.status,
          deliveredAt: new Date(),
        })
        .where(eq(webhookDeliveries.id, deliveryId))

      console.log(`[Webhook Delivery] Successfully delivered ${deliveryId} to ${callbackTarget} (HTTP ${response.status})`)
      recordOperationSpan({
        runtime,
        context: spanContext,
        name: 'weavz.webhook.deliver',
        startedAt: startTime,
        attributes: {
          'webhook.delivery_id': deliveryId,
          'webhook.event_type': eventType,
          'webhook.attempt': attempt,
          'http.status_code': response.status,
        },
        alwaysExport: true,
      })
      return
    }

    // Failure: non-2xx status
    throw new Error(`HTTP ${response.status}`)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const isTimeout = errorMessage.includes('aborted') || errorMessage.includes('timeout')
    const finalErrorMsg = isTimeout ? 'Request timeout (30s exceeded)' : errorMessage

    console.error(`[Webhook Delivery] Delivery failed (attempt ${attempt}/${WEBHOOK_MAX_RETRY_ATTEMPTS}):`, {
      deliveryId,
      callbackUrl: callbackTarget,
      eventType,
      error: finalErrorMsg,
    })

    // Retry logic
    if (attempt < WEBHOOK_MAX_RETRY_ATTEMPTS) {
      const retryDelay = WEBHOOK_RETRY_DELAYS[attempt - 1] // 0-indexed array

      await db
        .update(webhookDeliveries)
        .set({
          status: 'retrying',
          errorMessage: finalErrorMsg,
          attempt,
          observability: retryObservability,
        })
        .where(eq(webhookDeliveries.id, deliveryId))

      console.log(`[Webhook Delivery] Scheduling retry for ${deliveryId} in ${retryDelay}s`)
      recordOperationSpan({
        runtime,
        context: spanContext,
        name: 'weavz.webhook.retry_schedule',
        startedAt: Date.now(),
        attributes: {
          'webhook.delivery_id': deliveryId,
          'webhook.event_type': eventType,
          'webhook.attempt': attempt + 1,
          'retry.delay_seconds': retryDelay,
        },
        alwaysExport: true,
      })

      // CRITICAL FIX: Use queue for retry (CF Workers compatible)
      // setTimeout won't work in CF Workers - the callback is lost when request context ends
      const retryJob = {
        type: 'webhook-retry',
        deliveryId,
        callbackUrl,
        eventType,
        payload,
        headers,
        attempt: attempt + 1,
        observability: retryObservability,
      } as {
        type: 'webhook-retry'
        deliveryId: string
        callbackUrl: string
        eventType: string
        payload: unknown
        headers?: Record<string, string>
        signing?: { secretName?: string }
        attempt: number
        observability?: QueueObservabilityMetadata
      }
      if (signing?.secretName) retryJob.signing = { secretName: signing.secretName }
      await runtime.queue.send(QUEUE_NAMES.WEBHOOK, retryJob, {
        delaySeconds: retryDelay,
      })
    } else {
      // Final failure after max attempts
      await db
        .update(webhookDeliveries)
        .set({
          status: 'failed',
          errorMessage: finalErrorMsg,
          attempt,
        })
        .where(eq(webhookDeliveries.id, deliveryId))

      console.error(`[Webhook Delivery] Permanently failed after ${WEBHOOK_MAX_RETRY_ATTEMPTS} attempts:`, {
        deliveryId,
        callbackUrl: callbackTarget,
        eventType,
        finalError: finalErrorMsg,
      })

      // TODO: Send alert email to org admins about failed webhook
      // This is a critical customer-facing failure that needs attention
    }
    recordOperationSpan({
      runtime,
      context: spanContext,
      name: 'weavz.webhook.deliver',
      startedAt: startTime,
      attributes: {
        'webhook.delivery_id': deliveryId,
        'webhook.event_type': eventType,
        'webhook.attempt': attempt,
        'http.status_code': responseStatus,
      },
      error,
      alwaysExport: true,
    })
  }
}

/**
 * Process pending webhook retries
 *
 * This function should be called periodically (e.g., every minute) to process
 * webhook deliveries that are stuck in 'retrying' state and ready for next attempt.
 *
 * Note: This is a backup mechanism. The primary retry mechanism is the queue-based
 * retry in deliverWebhook(). This catches retries that were lost due to server restart.
 *
 * @param runtime Runtime instance
 */
export async function processPendingRetries(runtime: Runtime): Promise<void> {
  const db = runtime.db

  // Find deliveries that are:
  // 1. In 'retrying' status
  // 2. Created more than 5 minutes ago (should have been retried by now)
  // 3. Attempt count < max
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000)

  const pendingRetries = await db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.status, 'retrying'),
        lt(webhookDeliveries.createdAt, fiveMinutesAgo),
        lt(webhookDeliveries.attempt, WEBHOOK_MAX_RETRY_ATTEMPTS),
      ),
    )
    .limit(100) // Process in batches

  if (pendingRetries.length === 0) return

  console.log(`[Webhook Delivery] Processing ${pendingRetries.length} pending retries`)

  // Process each retry
  for (const delivery of pendingRetries) {
    try {
      const storedObservability = delivery.observability && typeof delivery.observability === 'object'
        ? delivery.observability as QueueObservabilityMetadata
        : undefined
      await deliverWebhook(
        runtime,
        delivery.id,
        delivery.callbackUrl,
        delivery.eventType,
        delivery.payload,
        delivery.headers as Record<string, string> | undefined,
        delivery.attempt + 1,
        storedObservability,
        delivery.signingSecretName ? { secretName: delivery.signingSecretName } : undefined,
      )
    } catch (err) {
      console.error(`[Webhook Delivery] Error processing pending retry ${delivery.id}:`, err)
    }
  }
}

/**
 * Get delivery statistics for an organization
 *
 * @param db Database instance
 * @param orgId Organization ID
 * @returns Delivery statistics
 */
export async function getDeliveryStats(db: Database, orgId: string): Promise<{
  total: number
  success: number
  failed: number
  pending: number
  retrying: number
}> {
  const deliveries = await db
    .select({ status: webhookDeliveries.status })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.orgId, orgId))

  const stats = {
    total: deliveries.length,
    success: 0,
    failed: 0,
    pending: 0,
    retrying: 0,
  }

  for (const d of deliveries) {
    if (d.status === 'success') stats.success++
    else if (d.status === 'failed') stats.failed++
    else if (d.status === 'pending') stats.pending++
    else if (d.status === 'retrying') stats.retrying++
  }

  return stats
}

/**
 * Get recent delivery history for a trigger source
 *
 * @param db Database instance
 * @param triggerSourceId Trigger source ID
 * @param limit Maximum number of records to return
 * @returns Recent delivery records
 */
export async function getDeliveryHistory(
  db: Database,
  triggerSourceId: string,
  limit: number = 50,
): Promise<Array<{
  id: string
  status: string
  httpStatus: number | null
  errorMessage: string | null
  attempt: number
  createdAt: Date
  deliveredAt: Date | null
}>> {
  return await db
    .select({
      id: webhookDeliveries.id,
      status: webhookDeliveries.status,
      httpStatus: webhookDeliveries.httpStatus,
      errorMessage: webhookDeliveries.errorMessage,
      attempt: webhookDeliveries.attempt,
      createdAt: webhookDeliveries.createdAt,
      deliveredAt: webhookDeliveries.deliveredAt,
    })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.triggerSourceId, triggerSourceId))
    .orderBy(webhookDeliveries.createdAt)
    .limit(limit)
}
