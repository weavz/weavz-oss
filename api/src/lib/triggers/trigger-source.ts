import { triggerSources, appEventRoutes, type TriggerSource } from '@weavz/core/db'
import { eq } from 'drizzle-orm'
import { generateSecureToken } from '@weavz/core/crypto'
import { addTriggerLifecycleJob, type QueueObservabilityMetadata } from '../queue/queues'
import { TriggerStrategy } from '../types/trigger'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'

// ============================================================================
// ENABLE TRIGGER
// ============================================================================

export interface EnableTriggerParams {
  orgId: string
  integrationName: string
  triggerName: string
  triggerType: TriggerStrategy
  simulate?: boolean
  pollingIntervalMinutes?: number
  renewConfiguration?: { cronExpression: string }
  callbackUrl?: string
  callbackHeaders?: Record<string, string>
  callbackMetadata?: Record<string, unknown>
  connectionResolve?: Record<string, unknown>
  observability?: QueueObservabilityMetadata
}

export async function enableTrigger(
  db: Database,
  runtime: Runtime,
  params: EnableTriggerParams
): Promise<TriggerSource> {
  const {
    orgId, integrationName, triggerName, triggerType,
    simulate = false, pollingIntervalMinutes, renewConfiguration,
    callbackUrl, callbackHeaders, callbackMetadata, connectionResolve,
  } = params

  let webhookPath: string | null = null
  if (triggerType === TriggerStrategy.WEBHOOK || triggerType === TriggerStrategy.APP_WEBHOOK) {
    webhookPath = `${orgId.slice(0, 8)}/${generateSecureToken(16)}`
  }

  const [triggerSource] = await db
    .insert(triggerSources)
    .values({
      orgId,
      triggerType: triggerType as 'WEBHOOK' | 'POLLING' | 'APP_WEBHOOK' | 'SCHEDULE',
      integrationName,
      triggerName,
      webhookPath,
      simulate,
      pollingIntervalMinutes,
      renewalCron: renewConfiguration?.cronExpression,
      callbackUrl,
      callbackHeaders,
      callbackMetadata,
      connectionResolve,
    })
    .returning()

  await addTriggerLifecycleJob(runtime, {
    type: 'ENABLE',
    orgId,
    triggerSourceId: triggerSource.id,
    observability: params.observability,
  })

  return triggerSource
}

// ============================================================================
// DISABLE TRIGGER
// ============================================================================

export async function disableTrigger(
  db: Database,
  runtime: Runtime,
  triggerSourceId: string,
  observability?: QueueObservabilityMetadata,
): Promise<void> {
  const [triggerSource] = await db
    .select()
    .from(triggerSources)
    .where(eq(triggerSources.id, triggerSourceId))
    .limit(1)

  if (!triggerSource) return

  // Remove scheduled jobs BEFORE deleting the row (the DISABLE lifecycle job
  // runs async and may not find the row by the time it processes)
  if (triggerSource.schedulerJobId) {
    await runtime.scheduler.removeRepeatingJob(triggerSource.schedulerJobId).catch(e =>
      console.error(`[DisableTrigger] Failed to remove polling job ${triggerSource.schedulerJobId}:`, e)
    )
  }
  if (triggerSource.renewalJobId) {
    await runtime.scheduler.removeRepeatingJob(triggerSource.renewalJobId).catch(e =>
      console.error(`[DisableTrigger] Failed to remove renewal job ${triggerSource.renewalJobId}:`, e)
    )
  }

  await addTriggerLifecycleJob(runtime, {
    type: 'DISABLE',
    orgId: triggerSource.orgId,
    triggerSourceId: triggerSource.id,
    triggerSource,
    observability,
  })

  // Use transaction to ensure atomic deletion (prevent orphaned app_event_routes)
  await db.transaction(async (tx) => {
    await tx.delete(appEventRoutes).where(eq(appEventRoutes.triggerSourceId, triggerSource.id))
    await tx.delete(triggerSources).where(eq(triggerSources.id, triggerSource.id))
  })
}

// ============================================================================
// LOOKUP FUNCTIONS
// ============================================================================

export async function getTriggerSource(db: Database, id: string): Promise<TriggerSource | null> {
  const [source] = await db.select().from(triggerSources).where(eq(triggerSources.id, id)).limit(1)
  return source || null
}

export async function getTriggerSourceByWebhookPath(
  db: Database,
  webhookPath: string
): Promise<TriggerSource | null> {
  const [source] = await db
    .select()
    .from(triggerSources)
    .where(eq(triggerSources.webhookPath, webhookPath))
    .limit(1)
  return source || null
}

export function getWebhookUrl(triggerSource: TriggerSource, publicUrl: string): string {
  return `${publicUrl}/api/v1/webhooks/${triggerSource.webhookPath}`
}
