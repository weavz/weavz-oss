import { triggerSources } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import { type RenewalJobData } from '@api/lib/queue/queues'
import { getIntegrationTrigger } from '@weavz/core/integrations'
import { createStore, preloadStoreEntries, applyStoreMutations } from '@api/lib/triggers/store'
import { resolveConnectionForTrigger, resolveFullConnectionForTrigger } from '../utils/connection-resolver'
import { createTriggerContext } from '../utils/trigger-context'
import { getWebhookUrl } from '@api/lib/triggers/trigger-source'
import type { Runtime } from '@weavz/core/providers'
import { logActivity } from '@weavz/core/observability'
import { getShardBinding } from '@api/lib/shards/shard-router'
import { executeTriggerViaShard } from '@api/lib/shards/shard-executor'
import { getTriggerPropsValue } from '@api/lib/triggers/trigger-input'
import { observabilityContextFromPayload } from '@api/lib/observability/propagation'

export async function processRenewalJob(data: RenewalJobData, runtime: Runtime): Promise<void> {
  const { orgId, triggerSourceId, integrationName, triggerName } = data
  const { db, cache, config } = runtime
  const observability = observabilityContextFromPayload(data.observability)

  const [triggerSource] = await db.select().from(triggerSources).where(eq(triggerSources.id, triggerSourceId)).limit(1)
  if (!triggerSource) { console.error(`Trigger source not found: ${triggerSourceId}`); return }
  if (triggerSource.orgId !== orgId) {
    console.error(`Trigger source org mismatch for ${triggerSourceId}: queued=${orgId}, actual=${triggerSource.orgId}`)
    return
  }
  if (triggerSource.simulate) return

  const integrationTrigger = await getIntegrationTrigger(integrationName, triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  if (integrationTrigger && integrationTrigger.onRenew) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = getWebhookUrl(triggerSource, config.publicUrl)

    const context = createTriggerContext({
      orgId, triggerSource, connection, store,
      payload: { body: {}, headers: {}, queryParams: {} },
      webhookUrl,
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      await integrationTrigger.onRenew(context)
      console.log(`Successfully renewed webhook for trigger ${triggerSourceId}`)
      await db.update(triggerSources).set({ updatedAt: new Date() }).where(eq(triggerSources.id, triggerSourceId))
      const log = logActivity(db, {
        orgId, type: 'trigger.renewed', resourceId: triggerSourceId, status: 'success',
        integrationName,
        metadata: { triggerName },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error renewing webhook for trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.renewed', resourceId: triggerSourceId, status: 'error',
        integrationName,
        metadata: { triggerName, error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      throw error
    }
  } else {
    // Shard execution fallback
    const shardKey = getShardBinding(integrationName)
    if (!shardKey) return
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) return

    const storeContextId = `trigger:${triggerSourceId}`
    const [fullConnection, storeData] = await Promise.all([
      resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
      preloadStoreEntries(db, orgId, storeContextId),
    ])
    const webhookUrl = getWebhookUrl(triggerSource, config.publicUrl)

    try {
      const result = await executeTriggerViaShard(runtime, shardFetcher, {
        integrationName,
        triggerName,
        hookType: 'onRenew',
        auth: fullConnection,
        propsValue,
        payload: { body: {}, headers: {}, queryParams: {} },
        webhookUrl,
        orgId,
        flowId: triggerSourceId,
        storeEntries: storeData,
        observability,
      })

      await applyStoreMutations(db, orgId, storeContextId, result.storeMutations)
      console.log(`Successfully renewed webhook for trigger ${triggerSourceId} via shard`)
      await db.update(triggerSources).set({ updatedAt: new Date() }).where(eq(triggerSources.id, triggerSourceId))
      const log = logActivity(db, {
        orgId, type: 'trigger.renewed', resourceId: triggerSourceId, status: 'success',
        integrationName,
        metadata: { triggerName, via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error renewing webhook for trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.renewed', resourceId: triggerSourceId, status: 'error',
        integrationName,
        metadata: { triggerName, error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      throw error
    }
  }
}
