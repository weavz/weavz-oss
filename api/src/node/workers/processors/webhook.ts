import { triggerSources, triggerEvents } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import type { WebhookJobData } from '@api/lib/queue/queues'
import { getIntegrationTrigger } from '@weavz/core/integrations'
import { createStore, preloadStoreEntries, applyStoreMutations } from '@api/lib/triggers/store'
import { resolveConnectionForTrigger, resolveFullConnectionForTrigger } from '../utils/connection-resolver'
import { createTriggerContext } from '../utils/trigger-context'
import { getWebhookUrl } from '@api/lib/triggers/trigger-source'
import { tryClaimEvent, unclaimEvent } from '@weavz/core/kv'
import { extractDedupeKey, removeDedupeKey } from '@api/lib/types/trigger'
import type { Runtime } from '@weavz/core/providers'
import { incrementUsage, isBillingEnforced, reserveActionUsageQuota } from '@weavz/core/billing'
import { logActivity } from '@weavz/core/observability'
import { createWebhookDelivery } from '@api/lib/webhooks/delivery'
import { getShardBinding } from '@api/lib/shards/shard-router'
import { executeTriggerViaShard } from '@api/lib/shards/shard-executor'
import { getTriggerPropsValue } from '@api/lib/triggers/trigger-input'
import { observabilityContextFromPayload } from '@api/lib/observability/propagation'
import { enqueueBillingLimitWarning } from '@api/lib/billing/limit-warnings'

export async function processWebhookJob(data: WebhookJobData, runtime: Runtime): Promise<void> {
  const { orgId, triggerSourceId, saveSampleData, httpRequestId } = data
  const payload = { ...data.payload }
  if (payload.body === undefined && typeof payload.rawBody === 'string') {
    try { payload.body = JSON.parse(payload.rawBody.replace(/^\uFEFF/, '')) } catch { payload.body = {} }
  }
  const { db, cache, config } = runtime
  const observability = observabilityContextFromPayload(data.observability)

  const [triggerSource] = await db.select().from(triggerSources).where(eq(triggerSources.id, triggerSourceId)).limit(1)
  if (!triggerSource) {
    console.error(`Trigger source not found: ${triggerSourceId}`)
    return
  }
  if (triggerSource.orgId !== orgId) {
    console.error(`Trigger source org mismatch for ${triggerSourceId}: queued=${orgId}, actual=${triggerSource.orgId}`)
    return
  }

  // Simulate mode: skip trigger run, usage, and delivery entirely
  if (triggerSource.simulate) return

  const integrationTrigger = await getIntegrationTrigger(triggerSource.integrationName, triggerSource.triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  let items: unknown[]

  if (integrationTrigger) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : undefined

    const context = createTriggerContext({
      orgId, triggerSource, connection, store,
      payload, webhookUrl,
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      items = await integrationTrigger.run(context)
    } catch (error) {
      console.error(`Error running trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.fired', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      return
    }
  } else {
    // Shard execution fallback (npm integrations via service bindings)
    const shardKey = getShardBinding(triggerSource.integrationName)
    if (!shardKey) {
      console.error(`Integration trigger not found and no shard available: ${triggerSource.integrationName}/${triggerSource.triggerName}`)
      return
    }
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) {
      console.error(`Shard worker '${shardKey}' is unavailable for trigger ${triggerSourceId}`)
      return
    }

    const storeContextId = `trigger:${triggerSourceId}`
    const [fullConnection, storeData] = await Promise.all([
      resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
      preloadStoreEntries(db, orgId, storeContextId),
    ])
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

    try {
      const result = await executeTriggerViaShard(runtime, shardFetcher, {
        integrationName: triggerSource.integrationName,
        triggerName: triggerSource.triggerName,
        hookType: 'run',
        auth: fullConnection,
        propsValue,
        payload: { body: payload.body, headers: payload.headers, queryParams: payload.queryParams, rawBody: payload.rawBody },
        webhookUrl,
        orgId,
        flowId: triggerSourceId,
        storeEntries: storeData,
        observability,
      })

      await applyStoreMutations(db, orgId, storeContextId, result.storeMutations)
      items = result.items || []
    } catch (error) {
      console.error(`Error running trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.fired', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      return
    }
  }

  if (!items || items.length === 0) return

  const receivedCount = items.length
  let quotaBlocked = false

  // Quota check: action tiers are prepaid capacity limits enforced through
  // per-item atomic reservation to avoid concurrent batch overruns.
  const billingEnabled = isBillingEnforced(config)

  // Deduplicate and deliver
  let deliveredCount = 0
  let dedupedCount = 0
  for (const rawItem of items) {
    const dedupeKey = extractDedupeKey(rawItem)
    if (dedupeKey) {
      const claimed = await tryClaimEvent(cache, triggerSourceId, dedupeKey)
      if (!claimed) {
        dedupedCount++
        continue
      }
    }

    const item = removeDedupeKey(rawItem)
    let actionUsageReserved = false
    if (billingEnabled && cache) {
      const usageQuota = await reserveActionUsageQuota(db, cache, orgId, 1, { billingEnabled })
      actionUsageReserved = usageQuota.reserved
      enqueueBillingLimitWarning(runtime, {
        orgId,
        metric: 'actions',
        metricLabel: 'Monthly actions',
        current: usageQuota.current,
        limit: usageQuota.limit,
        planName: usageQuota.plan,
      })
      if (!usageQuota.allowed) {
        quotaBlocked = true
        if (dedupeKey) await unclaimEvent(cache, triggerSourceId, dedupeKey)
        console.warn(`[Webhook] Quota exceeded for org ${orgId}, stopping delivery (${usageQuota.current}/${usageQuota.limit})`)
        break
      }
    }

    deliveredCount++

    // Save sample data if requested
    if (saveSampleData) {
      await db.insert(triggerEvents).values({
        orgId,
        triggerSourceId,
        sourceName: `${triggerSource.integrationName}/${triggerSource.triggerName}`,
        payload: item as object,
      })
    }

    if (!actionUsageReserved) {
      // Increment usage for each new-data trigger hit (fire-and-forget)
      const usagePromise = incrementUsage(db, orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to increment trigger action executions:', err)
      })

      // Ensure usage tracking completes in CF Workers
      if (runtime.executionCtx?.waitUntil) {
        runtime.executionCtx.waitUntil(usagePromise)
      }
    }

    // Deliver to callback URL with retry and tracking
    if (triggerSource.callbackUrl) {
      try {
        const callbackHeaders = (triggerSource.callbackHeaders as Record<string, string>) || {}

        const payload = {
          triggerSourceId,
          integrationName: triggerSource.integrationName,
          triggerName: triggerSource.triggerName,
          data: item,
          metadata: triggerSource.callbackMetadata,
        }

        // Create delivery record and attempt first delivery
        const { deliveryId, deliveryPromise } = await createWebhookDelivery(runtime, {
          orgId,
          triggerSourceId,
          callbackUrl: triggerSource.callbackUrl,
          eventType: 'trigger.fired',
          payload,
          headers: callbackHeaders,
          observability: data.observability,
        })

        // Ensure webhook delivery completes in CF Workers
        if (runtime.executionCtx?.waitUntil) {
          runtime.executionCtx.waitUntil(deliveryPromise)
        }
      } catch (error) {
        console.error(`Failed to create webhook delivery for ${triggerSource.callbackUrl}:`, error)
      }
    }
  }

  // Log activity on success (fire-and-forget)
  const successLog = logActivity(db, {
    orgId, type: 'trigger.fired', resourceId: triggerSourceId, status: 'success',
    integrationName: triggerSource.integrationName,
    metadata: { triggerName: triggerSource.triggerName, itemCount: deliveredCount, receivedCount, deliveredCount, dedupedCount, quotaBlocked },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(successLog)
}
