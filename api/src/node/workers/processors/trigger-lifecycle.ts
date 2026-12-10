import { triggerSources } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import type { TriggerLifecycleJobData } from '@api/lib/queue/queues'
import { getIntegrationTrigger } from '@weavz/core/integrations'
import { createStore, preloadStoreEntries, applyStoreMutations } from '@api/lib/triggers/store'
import { resolveConnectionForTrigger, resolveFullConnectionForTrigger } from '../utils/connection-resolver'
import { createTriggerContext, type CreateListenersCallback, type SetScheduleCallback } from '../utils/trigger-context'
import { getWebhookUrl } from '@api/lib/triggers/trigger-source'
import { storeListeners } from '@api/lib/app-events/app-event-routing'
import type { Runtime } from '@weavz/core/providers'
import { logActivity } from '@weavz/core/observability'
import { getShardBinding, isNodeNativeShardIntegration } from '@api/lib/shards/shard-router'
import { executeTriggerViaShard } from '@api/lib/shards/shard-executor'
import { executeTriggerViaNativeExecutor, getNativeExecutorBinding, isNativeExecutorTriggerSupported } from '@api/lib/native-executor/native-executor'
import { getTriggerPropsValue } from '@api/lib/triggers/trigger-input'
import { observabilityContextFromPayload } from '@api/lib/observability/propagation'

export async function processTriggerLifecycleJob(
  data: TriggerLifecycleJobData,
  runtime: Runtime
): Promise<void> {
  switch (data.type) {
    case 'ENABLE':
      return processEnableHook(data, runtime)
    case 'DISABLE':
      return processDisableHook(data, runtime)
    case 'HANDSHAKE':
      return processHandshakeHook(data, runtime)
    case 'TEST':
      return processTestHook(data, runtime)
  }
}

async function processEnableHook(data: TriggerLifecycleJobData, runtime: Runtime): Promise<void> {
  const { orgId, triggerSourceId } = data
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

  const integrationTrigger = await getIntegrationTrigger(triggerSource.integrationName, triggerSource.triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  let capturedSchedule: { cronExpression: string; timezone?: string } | null = null

  if (integrationTrigger && integrationTrigger.onEnable) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : undefined

    const pendingListenerOps: Promise<void>[] = []

    const onCreateListeners: CreateListenersCallback = async (params) => {
      console.log(`[TriggerLifecycle] Registering listeners for ${triggerSource.integrationName}: events=${params.events.join(',')}, identifier=${params.identifierValue}`)
      await storeListeners(db, {
        orgId, triggerSourceId: triggerSource.id,
        appName: triggerSource.integrationName,
        events: params.events, identifierValue: params.identifierValue,
      })
    }

    const scheduleHolder: { value: { cronExpression: string; timezone?: string } | null } = { value: null }
    const onSetSchedule: SetScheduleCallback = async (params) => {
      console.log(`[TriggerLifecycle] Schedule set for ${triggerSource.integrationName}: cron=${params.cronExpression}`)
      scheduleHolder.value = params
    }

    const context = createTriggerContext({
      orgId, triggerSource, connection, store,
      payload: { body: {}, headers: {}, queryParams: {} },
      webhookUrl, propsValue,
      onCreateListeners: (params) => {
        const op = onCreateListeners(params)
        pendingListenerOps.push(op)
        return op
      },
      onSetSchedule,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      await integrationTrigger.onEnable(context)
      if (pendingListenerOps.length > 0) {
        await Promise.all(pendingListenerOps)
      }
      console.log(`Successfully enabled trigger ${triggerSourceId}`)
      const log = logActivity(db, {
        orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error enabling trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE', error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      throw error
    }

    capturedSchedule = scheduleHolder.value
  } else {
    const nativeExecutor = isNodeNativeShardIntegration(triggerSource.integrationName) && isNativeExecutorTriggerSupported(triggerSource.integrationName, triggerSource.triggerName)
      ? getNativeExecutorBinding(runtime)
      : null
    if (nativeExecutor) {
      const storeContextId = `trigger:${triggerSourceId}`
      const [fullConnection, storeData] = await Promise.all([
        resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
        preloadStoreEntries(db, orgId, storeContextId),
      ])
      const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

      try {
        const result = await executeTriggerViaNativeExecutor(runtime, nativeExecutor, {
          integrationName: triggerSource.integrationName,
          triggerName: triggerSource.triggerName,
          hookType: 'onEnable',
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

        if (result.createListeners) {
          await storeListeners(db, {
            orgId, triggerSourceId: triggerSource.id,
            appName: triggerSource.integrationName,
            events: result.createListeners.events,
            identifierValue: result.createListeners.identifierValue,
          })
        }

        capturedSchedule = result.schedule || null

        console.log(`Successfully enabled trigger ${triggerSourceId} via native executor`)
        const log = logActivity(db, {
          orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE', via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
      } catch (error) {
        console.error(`Error enabling trigger ${triggerSourceId} via native executor:`, error)
        const errLog = logActivity(db, {
          orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE', error: error instanceof Error ? error.message : String(error), via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
        throw error
      }
    } else {
    // Shard execution fallback
    const shardKey = getShardBinding(triggerSource.integrationName)
    if (!shardKey) return // No local trigger and no shard — nothing to do
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) return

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
        hookType: 'onEnable',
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

      // Handle createListeners from shard
      if (result.createListeners) {
        await storeListeners(db, {
          orgId, triggerSourceId: triggerSource.id,
          appName: triggerSource.integrationName,
          events: result.createListeners.events,
          identifierValue: result.createListeners.identifierValue,
        })
      }

      capturedSchedule = result.schedule || null

      console.log(`Successfully enabled trigger ${triggerSourceId} via shard`)
      const log = logActivity(db, {
        orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE', via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error enabling trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'ENABLE', error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      throw error
    }
    }
  }

  // Wire up scheduler for polling/schedule triggers
  if (triggerSource.triggerType === 'POLLING' || capturedSchedule) {
    const jobId = `polling:${triggerSource.id}`
    const intervalMinutes = triggerSource.pollingIntervalMinutes || 1
    const cronExpression = capturedSchedule?.cronExpression || `*/${intervalMinutes} * * * *`

    await runtime.scheduler.upsertRepeatingJob({
      jobId,
      queueName: 'polling-triggers',
      data: { orgId, triggerSourceId: triggerSource.id, integrationName: triggerSource.integrationName, triggerName: triggerSource.triggerName },
      cronExpression,
      timezone: capturedSchedule?.timezone,
    })

    await db.update(triggerSources)
      .set({ schedulerJobId: jobId, updatedAt: new Date() })
      .where(eq(triggerSources.id, triggerSource.id))
  }

  // Wire up renewal scheduler if renewal cron is set
  if (triggerSource.renewalCron) {
    const renewalJobId = `renewal:${triggerSource.id}`
    await runtime.scheduler.upsertRepeatingJob({
      jobId: renewalJobId,
      queueName: 'webhook-renewal',
      data: { orgId, triggerSourceId: triggerSource.id, integrationName: triggerSource.integrationName, triggerName: triggerSource.triggerName },
      cronExpression: triggerSource.renewalCron,
    })

    await db.update(triggerSources)
      .set({ renewalJobId, updatedAt: new Date() })
      .where(eq(triggerSources.id, triggerSource.id))
  }
}

async function processDisableHook(data: TriggerLifecycleJobData, runtime: Runtime): Promise<void> {
  const { orgId, triggerSourceId } = data
  const { db, cache, config } = runtime
  const observability = observabilityContextFromPayload(data.observability)

  const [liveTriggerSource] = await db.select().from(triggerSources).where(eq(triggerSources.id, triggerSourceId)).limit(1)
  const triggerSource = liveTriggerSource || data.triggerSource
  if (!triggerSource) {
    console.log(`Trigger source ${triggerSourceId} already deleted and no disable snapshot was provided, skipping onDisable`)
    return
  }
  if (triggerSource.orgId !== orgId) {
    console.error(`Trigger source org mismatch for ${triggerSourceId}: queued=${orgId}, actual=${triggerSource.orgId}`)
    return
  }

  const integrationTrigger = await getIntegrationTrigger(triggerSource.integrationName, triggerSource.triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  if (integrationTrigger && integrationTrigger.onDisable) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, triggerSource.orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : undefined

    const context = createTriggerContext({
      orgId: triggerSource.orgId, triggerSource, connection, store,
      payload: { body: {}, headers: {}, queryParams: {} },
      webhookUrl,
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      await integrationTrigger.onDisable(context)
      console.log(`Successfully disabled trigger ${triggerSourceId}`)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error disabling trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE', error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
  } else {
    const nativeExecutor = isNodeNativeShardIntegration(triggerSource.integrationName) && isNativeExecutorTriggerSupported(triggerSource.integrationName, triggerSource.triggerName)
      ? getNativeExecutorBinding(runtime)
      : null
    if (nativeExecutor) {
      const storeContextId = `trigger:${triggerSourceId}`
      const [fullConnection, storeData] = await Promise.all([
        resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
        preloadStoreEntries(db, triggerSource.orgId, storeContextId),
      ])
      const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

      try {
        const result = await executeTriggerViaNativeExecutor(runtime, nativeExecutor, {
          integrationName: triggerSource.integrationName,
          triggerName: triggerSource.triggerName,
          hookType: 'onDisable',
          auth: fullConnection,
          propsValue,
          payload: { body: {}, headers: {}, queryParams: {} },
          webhookUrl,
          orgId: triggerSource.orgId,
          flowId: triggerSourceId,
          storeEntries: storeData,
          observability,
        })

        await applyStoreMutations(db, triggerSource.orgId, storeContextId, result.storeMutations)
        console.log(`Successfully disabled trigger ${triggerSourceId} via native executor`)
        const log = logActivity(db, {
          orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE', via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
      } catch (error) {
        console.error(`Error disabling trigger ${triggerSourceId} via native executor:`, error)
        const errLog = logActivity(db, {
          orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE', error: error instanceof Error ? error.message : String(error), via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      }
    } else {
    // Shard execution fallback
    const shardKey = getShardBinding(triggerSource.integrationName)
    if (!shardKey) return
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) return

    const storeContextId = `trigger:${triggerSourceId}`
    const [fullConnection, storeData] = await Promise.all([
      resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
      preloadStoreEntries(db, triggerSource.orgId, storeContextId),
    ])
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

    try {
      const result = await executeTriggerViaShard(runtime, shardFetcher, {
        integrationName: triggerSource.integrationName,
        triggerName: triggerSource.triggerName,
        hookType: 'onDisable',
        auth: fullConnection,
        propsValue,
        payload: { body: {}, headers: {}, queryParams: {} },
        webhookUrl,
        orgId: triggerSource.orgId,
        flowId: triggerSourceId,
        storeEntries: storeData,
        observability,
      })

      await applyStoreMutations(db, triggerSource.orgId, storeContextId, result.storeMutations)
      console.log(`Successfully disabled trigger ${triggerSourceId} via shard`)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE', via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error disabling trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'DISABLE', error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
    }
  }
}

async function processHandshakeHook(data: TriggerLifecycleJobData, runtime: Runtime): Promise<void> {
  const { triggerSourceId, webhookPayload } = data
  if (!webhookPayload) { console.error('No webhook payload for handshake'); return }
  const observability = observabilityContextFromPayload(data.observability)

  const { db, cache, config } = runtime

  const [triggerSource] = await db.select().from(triggerSources).where(eq(triggerSources.id, triggerSourceId)).limit(1)
  if (!triggerSource) { console.error(`Trigger source not found: ${triggerSourceId}`); return }
  if (triggerSource.orgId !== data.orgId) {
    console.error(`Trigger source org mismatch for ${triggerSourceId}: queued=${data.orgId}, actual=${triggerSource.orgId}`)
    return
  }

  const integrationTrigger = await getIntegrationTrigger(triggerSource.integrationName, triggerSource.triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  if (integrationTrigger && integrationTrigger.onHandshake) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, triggerSource.orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : undefined

    const context = createTriggerContext({
      orgId: triggerSource.orgId, triggerSource, connection, store,
      payload: webhookPayload, webhookUrl,
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      const result = await integrationTrigger.onHandshake(context)
      console.log(`Handshake completed for trigger ${triggerSourceId}:`, result)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'HANDSHAKE' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error handling handshake for trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'HANDSHAKE', error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
  } else {
    // Shard execution fallback
    const shardKey = getShardBinding(triggerSource.integrationName)
    if (!shardKey) return
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) return

    const storeContextId = `trigger:${triggerSourceId}`
    const [fullConnection, storeData] = await Promise.all([
      resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
      preloadStoreEntries(db, triggerSource.orgId, storeContextId),
    ])
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

    try {
      const result = await executeTriggerViaShard(runtime, shardFetcher, {
        integrationName: triggerSource.integrationName,
        triggerName: triggerSource.triggerName,
        hookType: 'onHandshake',
        auth: fullConnection,
        propsValue,
        payload: { body: webhookPayload.body, headers: webhookPayload.headers, queryParams: webhookPayload.queryParams },
        webhookUrl,
        orgId: triggerSource.orgId,
        flowId: triggerSourceId,
        storeEntries: storeData,
        observability,
      })

      await applyStoreMutations(db, triggerSource.orgId, storeContextId, result.storeMutations)
      console.log(`Handshake completed for trigger ${triggerSourceId} via shard:`, result.handshakeResult)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'HANDSHAKE', via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error handling handshake for trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'HANDSHAKE', error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
  }
}

async function processTestHook(data: TriggerLifecycleJobData, runtime: Runtime): Promise<void> {
  const { triggerSourceId } = data
  const { db, cache, config } = runtime
  const observability = observabilityContextFromPayload(data.observability)

  const [triggerSource] = await db.select().from(triggerSources).where(eq(triggerSources.id, triggerSourceId)).limit(1)
  if (!triggerSource) { console.error(`Trigger source not found: ${triggerSourceId}`); return }
  if (triggerSource.orgId !== data.orgId) {
    console.error(`Trigger source org mismatch for ${triggerSourceId}: queued=${data.orgId}, actual=${triggerSource.orgId}`)
    return
  }

  const integrationTrigger = await getIntegrationTrigger(triggerSource.integrationName, triggerSource.triggerName)
  const propsValue = getTriggerPropsValue(triggerSource)

  if (integrationTrigger) {
    // Local execution path
    const connection = await resolveConnectionForTrigger(
      db, cache, config.encryptionKey,
      triggerSource.connectionResolve as Record<string, unknown> | null,
      { runtime, observability },
    )
    const store = createStore(db, triggerSource.orgId, `trigger:${triggerSourceId}`)
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : undefined

    const context = createTriggerContext({
      orgId: triggerSource.orgId, triggerSource, connection, store,
      payload: { body: {}, headers: {}, queryParams: {} },
      webhookUrl,
      propsValue,
      publicUrl: config.publicUrl,
      runtime,
    })

    try {
      const testFn = integrationTrigger.test || integrationTrigger.run
      const items = await testFn(context)
      console.log(`Test completed for trigger ${triggerSourceId}: ${(items as unknown[])?.length || 0} items`)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', itemCount: (items as unknown[])?.length || 0 },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error testing trigger ${triggerSourceId}:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', error: error instanceof Error ? error.message : String(error) },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
  } else {
    const nativeExecutor = isNodeNativeShardIntegration(triggerSource.integrationName) && isNativeExecutorTriggerSupported(triggerSource.integrationName, triggerSource.triggerName)
      ? getNativeExecutorBinding(runtime)
      : null
    if (nativeExecutor) {
      const storeContextId = `trigger:${triggerSourceId}`
      const [fullConnection, storeData] = await Promise.all([
        resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
        preloadStoreEntries(db, triggerSource.orgId, storeContextId),
      ])
      const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

      try {
        const result = await executeTriggerViaNativeExecutor(runtime, nativeExecutor, {
          integrationName: triggerSource.integrationName,
          triggerName: triggerSource.triggerName,
          hookType: 'test',
          auth: fullConnection,
          propsValue,
          payload: { body: {}, headers: {}, queryParams: {} },
          webhookUrl,
          orgId: triggerSource.orgId,
          flowId: triggerSourceId,
          storeEntries: storeData,
          observability,
        })

        await applyStoreMutations(db, triggerSource.orgId, storeContextId, result.storeMutations)
        console.log(`Test completed for trigger ${triggerSourceId} via native executor: ${result.items?.length || 0} items`)
        const log = logActivity(db, {
          orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', itemCount: result.items?.length || 0, via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
      } catch (error) {
        console.error(`Error testing trigger ${triggerSourceId} via native executor:`, error)
        const errLog = logActivity(db, {
          orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
          integrationName: triggerSource.integrationName,
          metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', error: error instanceof Error ? error.message : String(error), via: 'native-executor' },
        })
        if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
      }
    } else {
    // Shard execution fallback
    const shardKey = getShardBinding(triggerSource.integrationName)
    if (!shardKey) {
      console.error(`Integration trigger not found and no shard available: ${triggerSource.integrationName}/${triggerSource.triggerName}`)
      return
    }
    const shardFetcher = config.shardBindings?.[shardKey]
    if (!shardFetcher) return

    const storeContextId = `trigger:${triggerSourceId}`
    const [fullConnection, storeData] = await Promise.all([
      resolveFullConnectionForTrigger(db, cache, config.encryptionKey, triggerSource.connectionResolve as Record<string, unknown> | null, { runtime, observability }),
      preloadStoreEntries(db, triggerSource.orgId, storeContextId),
    ])
    const webhookUrl = triggerSource.webhookPath ? getWebhookUrl(triggerSource, config.publicUrl) : ''

    try {
      const result = await executeTriggerViaShard(runtime, shardFetcher, {
        integrationName: triggerSource.integrationName,
        triggerName: triggerSource.triggerName,
        hookType: 'test',
        auth: fullConnection,
        propsValue,
        payload: { body: {}, headers: {}, queryParams: {} },
        webhookUrl,
        orgId: triggerSource.orgId,
        flowId: triggerSourceId,
        storeEntries: storeData,
        observability,
      })

      await applyStoreMutations(db, triggerSource.orgId, storeContextId, result.storeMutations)
      console.log(`Test completed for trigger ${triggerSourceId} via shard: ${result.items?.length || 0} items`)
      const log = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'success',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', itemCount: result.items?.length || 0, via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(log)
    } catch (error) {
      console.error(`Error testing trigger ${triggerSourceId} via shard:`, error)
      const errLog = logActivity(db, {
        orgId: triggerSource.orgId, type: 'trigger.lifecycle', resourceId: triggerSourceId, status: 'error',
        integrationName: triggerSource.integrationName,
        metadata: { triggerName: triggerSource.triggerName, hookType: 'TEST', error: error instanceof Error ? error.message : String(error), via: 'shard' },
      })
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(errLog)
    }
    }
  }
}
