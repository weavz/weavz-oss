import { triggerSources, triggerEvents } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import type { PollingJobData } from '@api/lib/queue/queues'
import { getIntegrationTrigger } from '@weavz/core/integrations'
import { createStore, preloadStoreEntries, applyStoreMutations } from '@api/lib/triggers/store'
import { resolveConnectionForTrigger, resolveFullConnectionForTrigger } from '../utils/connection-resolver'
import { createTriggerContext } from '../utils/trigger-context'
import { tryClaimEvent, unclaimEvent } from '@weavz/core/kv'
import { extractDedupeKey, removeDedupeKey } from '@api/lib/types/trigger'
import type { Runtime } from '@weavz/core/providers'
import { incrementUsage, isBillingEnforced, reserveActionUsageQuota } from '@weavz/core/billing'
import { logActivity } from '@weavz/core/observability'
import { createWebhookDelivery } from '@api/lib/webhooks/delivery'
import { getShardBinding, isNodeNativeShardIntegration } from '@api/lib/shards/shard-router'
import { executeTriggerViaShard } from '@api/lib/shards/shard-executor'
import { executeTriggerViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorTriggerSupported } from '@api/lib/native-executor/native-executor'
import { getTriggerPropsValue } from '@api/lib/triggers/trigger-input'
import { observabilityContextFromPayload } from '@api/lib/observability/propagation'
import { enqueueBillingLimitWarning } from '@api/lib/billing/limit-warnings'

/**
 * Compute a SHA-256 hash of a JSON-serialized item for fallback dedup.
 * Used when a trigger's run() returns items without _dedupe_key.
 */
async function computeItemHash(item: unknown): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify(item))
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function processPollingJob(data: PollingJobData, runtime: Runtime): Promise<void> {
  const { orgId, triggerSourceId, integrationName, triggerName } = data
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
  if (triggerSource.simulate) return

  const integrationTrigger = await getIntegrationTrigger(integrationName, triggerName)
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

    const context = createTriggerContext({
      orgId, triggerSource, connection, store,
      payload: { body: {}, headers: {}, queryParams: {} },
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      items = await integrationTrigger.run(context)
    } catch (error) {
      console.error(`Error polling trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.polled', resourceId: triggerSourceId, status: 'error',
        integrationName,
        metadata: { triggerName, error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      return
    }
  } else {
    // Native sidecar fallback for node-native polling triggers.
    const nativeExecutor = isNodeNativeShardIntegration(integrationName) && isNativeExecutorTriggerSupported(integrationName, triggerName)
      ? getNativeExecutorBinding(runtime)
      : null
    if (nativeExecutor) {
      const storeContextId = `trigger:${triggerSourceId}`
      const [fullConnection, storeData] = await Promise.all([
        resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
        preloadStoreEntries(db, orgId, storeContextId),
      ])

      try {
        const result = await executeTriggerViaNativeExecutor(runtime, nativeExecutor, {
          integrationName,
          triggerName,
          hookType: 'run',
          auth: fullConnection,
          propsValue,
          payload: { body: {}, headers: {}, queryParams: {} },
          webhookUrl: '',
          orgId,
          flowId: triggerSourceId,
          storeEntries: storeData,
          observability,
        })

        await applyStoreMutations(db, orgId, storeContextId, result.storeMutations)
        items = result.items || []
      } catch (error) {
        console.error(`Error polling trigger ${triggerSourceId} via native executor:`, error)
        const errLog = logActivity(db, {
          orgId, type: 'trigger.polled', resourceId: triggerSourceId, status: 'error',
          integrationName,
          metadata: { triggerName, error: error instanceof Error ? error.message : String(error), via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
        return
      }
    } else {
      // Shard execution fallback
      const shardKey = getShardBinding(integrationName)
      if (!shardKey) {
        console.error(`Integration trigger not found and no shard available: ${integrationName}/${triggerName}`)
        return
      }
      const shardFetcher = config.shardBindings?.[shardKey]
      if (!shardFetcher) {
        console.error(`Shard worker '${shardKey}' is unavailable for polling trigger ${triggerSourceId}`)
        return
      }

      const storeContextId = `trigger:${triggerSourceId}`
      const [fullConnection, storeData] = await Promise.all([
        resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
        preloadStoreEntries(db, orgId, storeContextId),
      ])

      try {
        const result = await executeTriggerViaShard(runtime, shardFetcher, {
          integrationName,
          triggerName,
          hookType: 'run',
          auth: fullConnection,
          propsValue,
          payload: { body: {}, headers: {}, queryParams: {} },
          webhookUrl: '',
          orgId,
          flowId: triggerSourceId,
          storeEntries: storeData,
          observability,
        })

        await applyStoreMutations(db, orgId, storeContextId, result.storeMutations)
        items = result.items || []
      } catch (error) {
        console.error(`Error polling trigger ${triggerSourceId} via shard:`, error)
        const errLog = logActivity(db, {
          orgId, type: 'trigger.polled', resourceId: triggerSourceId, status: 'error',
          integrationName,
          metadata: { triggerName, error: error instanceof Error ? error.message : String(error), via: 'shard' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
        return
      }
    }
  }

  // Update lastPolledAt after successful poll
  await db.update(triggerSources)
    .set({ lastPolledAt: new Date() })
    .where(eq(triggerSources.id, triggerSourceId))

  if (!items || items.length === 0) return

  const receivedCount = items.length
  let quotaBlocked = false

  // Quota check: action tiers are prepaid capacity limits enforced through
  // per-item atomic reservation to avoid concurrent batch overruns.
  const billingEnabled = isBillingEnforced(config)

  // Dedup TTL: 3x the polling interval (minimum 900s = 15 min)
  const pollingIntervalMin = (triggerSource as any).pollingIntervalMinutes ?? 5
  const dedupTtl = Math.max(900, pollingIntervalMin * 60 * 3)

  let deliveredCount = 0
  let dedupedCount = 0
  for (const rawItem of items) {
    // Use trigger-provided dedup key, or fallback to hash-based dedup
    let dedupeKey = extractDedupeKey(rawItem)
    if (!dedupeKey) {
      dedupeKey = await computeItemHash(rawItem)
    }

    const claimed = await tryClaimEvent(cache, triggerSourceId, dedupeKey, dedupTtl)
    if (!claimed) {
      dedupedCount++
      continue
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
        await unclaimEvent(cache, triggerSourceId, dedupeKey)
        console.warn(`[Polling] Quota exceeded for org ${orgId}, stopping delivery (${usageQuota.current}/${usageQuota.limit})`)
        break
      }
    }

    deliveredCount++

    if (!actionUsageReserved) {
      // Increment usage for each new-data trigger hit (fire-and-forget)
      const usagePromise = incrementUsage(db, orgId, 'actionExecutions').catch((err) => {
        console.error('[Usage] Failed to increment polling action executions:', err)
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

        const { deliveryId, deliveryPromise } = await createWebhookDelivery(runtime, {
          orgId,
          triggerSourceId,
          callbackUrl: triggerSource.callbackUrl,
          eventType: 'trigger.polled',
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
    orgId, type: 'trigger.polled', resourceId: triggerSourceId, status: 'success',
    integrationName,
    metadata: { triggerName, itemCount: deliveredCount, receivedCount, deliveredCount, dedupedCount, quotaBlocked },
  })
  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(successLog)
}
