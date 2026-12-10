import { appEventRoutes, appWebhookSecrets } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { encryptObject, decryptObject, type EncryptedObject, hashObject } from '@weavz/core/crypto'
import { type QueueObservabilityMetadata, type WebhookJobData } from '../queue/queues'
import { tryClaimRawEvent } from '@weavz/core/kv'
import {
  getIntegrationEventProcessors,
  type EventPayload,
  type ParseEventResponse,
} from '@weavz/core/integrations'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { getShardBinding } from '../shards/shard-router'
import { processEventViaShard } from '../shards/shard-executor'
import { observabilityContextFromPayload } from '../observability/propagation'

const UNSIGNED_APP_EVENT_INTEGRATIONS = new Set<string>()

export function isAppEventVerificationRequired(integrationName: string): boolean {
  return !UNSIGNED_APP_EVENT_INTEGRATIONS.has(integrationName)
}

// ============================================================================
// WEBHOOK SECRETS
// ============================================================================

export async function setWebhookSecret(
  db: Database,
  encryptionKey: string,
  orgId: string,
  integrationName: string,
  secret: string
): Promise<void> {
  const encrypted = await encryptObject(secret, encryptionKey)

  await db
    .insert(appWebhookSecrets)
    .values({ orgId, integrationName, secret: encrypted })
    .onConflictDoUpdate({
      target: [appWebhookSecrets.orgId, appWebhookSecrets.integrationName],
      set: { secret: encrypted, updatedAt: new Date() },
    })
}

export async function getWebhookSecret(
  db: Database,
  encryptionKey: string,
  orgId: string,
  integrationName: string
): Promise<string | null> {
  const [row] = await db
    .select({ secret: appWebhookSecrets.secret })
    .from(appWebhookSecrets)
    .where(
      and(eq(appWebhookSecrets.orgId, orgId), eq(appWebhookSecrets.integrationName, integrationName))
    )
    .limit(1)

  if (!row) return null
  return await decryptObject(row.secret as EncryptedObject, encryptionKey) as string
}

export async function deleteWebhookSecret(
  db: Database,
  orgId: string,
  integrationName: string
): Promise<void> {
  await db
    .delete(appWebhookSecrets)
    .where(
      and(eq(appWebhookSecrets.orgId, orgId), eq(appWebhookSecrets.integrationName, integrationName))
    )
}

// ============================================================================
// EVENT ROUTING
// ============================================================================

export async function storeListeners(
  db: Database,
  params: {
    orgId: string
    triggerSourceId: string
    appName: string
    events: string[]
    identifierValue: string
  }
): Promise<void> {
  const { orgId, triggerSourceId, appName, events, identifierValue } = params

  for (const event of events) {
    await db
      .insert(appEventRoutes)
      .values({ orgId, triggerSourceId, appName, event, identifierValue })
      .onConflictDoNothing({
        target: [appEventRoutes.triggerSourceId, appEventRoutes.appName, appEventRoutes.event, appEventRoutes.identifierValue],
      })
    console.log(`[AppEventRouting] Inserted route: ${appName}/${event}/${identifierValue} → trigger ${triggerSourceId}`)
  }
}

export async function findListeners(
  db: Database,
  params: {
    appName: string
    event: string
    identifierValue: string
  }
): Promise<Array<{ triggerSourceId: string; orgId: string }>> {
  const { appName, event, identifierValue } = params

  return db
    .select({
      triggerSourceId: appEventRoutes.triggerSourceId,
      orgId: appEventRoutes.orgId,
    })
    .from(appEventRoutes)
    .where(
      and(
        eq(appEventRoutes.appName, appName),
        eq(appEventRoutes.event, event),
        eq(appEventRoutes.identifierValue, identifierValue)
      )
    )
}

// ============================================================================
// EVENT PROCESSING
// ============================================================================

export interface ProcessAppEventResult {
  reply?: {
    status: number
    headers: Record<string, string>
    body: unknown
  }
  triggersMatched: number
  event?: string
  identifierValue?: string
  inlineJobs?: WebhookJobData[]
}

export async function processAppEvent(
  runtime: Runtime,
  db: Database,
  params: {
    integrationName: string
    payload: EventPayload
    publicUrl: string
    orgId?: string  // If provided, skip platform verification and only verify with this org's secret
    observability?: QueueObservabilityMetadata
  }
): Promise<ProcessAppEventResult> {
  const { integrationName, payload, publicUrl, orgId: targetOrgId } = params
  const verificationRequired = isAppEventVerificationRequired(integrationName)

  const processors = await getIntegrationEventProcessors(integrationName)
  if (!processors) {
    // Try shard fallback for event processing
    return processAppEventViaShard(runtime, db, params)
  }

  const encryptionKey = runtime.config.encryptionKey
  let platformVerified = false

  if (targetOrgId) {
    // Org-specific route: skip platform verification, verify with org's DB secret only.
    // A webhook secret is REQUIRED for signed org-specific routes — no secret = reject.
    if (verificationRequired && !encryptionKey) {
      return {
        reply: { status: 500, headers: {}, body: { error: 'Encryption key not configured' } },
        triggersMatched: 0,
      }
    }
    if (verificationRequired) {
      const orgSecret = await getWebhookSecret(db, encryptionKey, targetOrgId, integrationName)
      if (!orgSecret) {
        console.warn(`[AppEvent] No webhook secret configured for ${integrationName}, org ${targetOrgId}`)
        return {
          reply: { status: 401, headers: {}, body: { error: 'No webhook secret configured for this organization' } },
          triggersMatched: 0,
        }
      }
      const appWebhookUrl = `${publicUrl}/api/v1/app-events/${integrationName}/${targetOrgId}`
      const isValid = await processors.verify({ webhookSecret: orgSecret, payload, appWebhookUrl })
      if (!isValid) {
        console.warn(`[AppEvent] Invalid org signature for ${integrationName}, org ${targetOrgId}`)
        return {
          reply: { status: 401, headers: {}, body: { error: 'Invalid signature' } },
          triggersMatched: 0,
        }
      }
    }
  } else {
    // Platform route: Phase 1 — platform-level signing secret verification (env var)
    const secretKey = `${integrationName.toUpperCase()}_SIGNING_SECRET`
    const platformSecret = runtime.config.signingSecrets?.[secretKey]
    if (platformSecret) {
      const appWebhookUrl = `${publicUrl}/api/v1/app-events/${integrationName}`
      const isValid = await processors.verify({ webhookSecret: platformSecret, payload, appWebhookUrl })
      if (!isValid) {
        console.warn(`[AppEvent] Invalid platform signature for ${integrationName}`)
        // Don't hard-fail: fall through to per-org verification for mixed setups
      } else {
        platformVerified = true
      }
    }
  }

  let parseResult: ParseEventResponse
  try {
    parseResult = processors.parseAndReply({ payload, server: { publicUrl } })
  } catch (error) {
    console.error(`[AppEvent] Error parsing event for ${integrationName}:`, error)
    return {
      reply: { status: 400, headers: {}, body: { error: 'Failed to parse event' } },
      triggersMatched: 0,
    }
  }

  if (parseResult.reply) {
    return {
      reply: { status: 200, headers: parseResult.reply.headers, body: parseResult.reply.body },
      triggersMatched: 0,
    }
  }

  if (!parseResult.event || !parseResult.identifierValue) {
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
    }
  }

  const { event, identifierValue } = parseResult

  let listeners = await findListeners(db, { appName: integrationName, event, identifierValue })

  // If org-specific route, filter listeners to that org
  if (targetOrgId) {
    listeners = listeners.filter(l => l.orgId === targetOrgId)
  }

  if (listeners.length === 0) {
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  // Phase 2: Per-org signing secret verification (DB secrets)
  // Only needed on platform route when platform verification didn't pass
  const appWebhookUrl = `${publicUrl}/api/v1/app-events/${integrationName}`

  const inlineJobs: WebhookJobData[] = []
  for (const listener of listeners) {
    // If org-specific route, we already verified above. If platform verified, skip per-org.
    if (!targetOrgId && !platformVerified && verificationRequired) {
      if (!encryptionKey) {
        console.warn(`[AppEvent] Cannot verify ${integrationName} for org ${listener.orgId}: encryption key not configured`)
        continue
      }
      const orgSecret = await getWebhookSecret(db, encryptionKey, listener.orgId, integrationName)
      if (!orgSecret) {
        console.warn(`[AppEvent] No webhook secret configured for signed ${integrationName}, org ${listener.orgId}`)
        continue
      }
      const isValid = await processors.verify({ webhookSecret: orgSecret, payload, appWebhookUrl })
      if (!isValid) {
        console.warn(`[AppEvent] Invalid org signature for ${integrationName}, org ${listener.orgId}`)
        continue
      }
    }

    inlineJobs.push({
      type: 'WEBHOOK',
      orgId: listener.orgId,
      triggerSourceId: listener.triggerSourceId,
      payload: {
        body: payload.body,
        headers: payload.headers,
        queryParams: payload.queryParams,
      },
      saveSampleData: false,
      httpRequestId: params.observability?.requestId || crypto.randomUUID(),
      observability: params.observability,
    })
  }

  if (!targetOrgId && verificationRequired && !platformVerified && inlineJobs.length === 0) {
    // No listeners matched after per-org verification — report as invalid signature
    return {
      reply: { status: 401, headers: {}, body: { error: 'Invalid signature' } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  // HTTP-layer deduplication happens only after signature verification has passed
  // for at least one listener, so forged events cannot claim real dedupe keys.
  const rawDedupeKey = await extractRawEventDedupeKey(integrationName, payload, targetOrgId)
  const isNewEvent = await tryClaimRawEvent(runtime.cache, rawDedupeKey)
  if (!isNewEvent) {
    console.log(`[AppEvent] Dropping duplicate ${integrationName} event: ${rawDedupeKey.slice(0, 80)}`)
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  return {
    reply: { status: 200, headers: {}, body: { ok: true } },
    triggersMatched: inlineJobs.length,
    event,
    identifierValue,
    inlineJobs,
  }
}

async function extractRawEventDedupeKey(integrationName: string, payload: EventPayload, orgId?: string): Promise<string> {
  const scope = orgId ? `${orgId}:` : ''
  const body = payload.body as Record<string, unknown> | undefined

  if (body && typeof body === 'object') {
    if (body.event_id && typeof body.event_id === 'string') {
      return `${integrationName}:${scope}event_id:${body.event_id}`
    }

    const envelopeIdFields = ['id', 'uuid', 'request_id', 'delivery_id', 'message_id']
    for (const field of envelopeIdFields) {
      const val = body[field]
      if (val && (typeof val === 'string' || typeof val === 'number')) {
        return `${integrationName}:${scope}${field}:${val}`
      }
    }
  }

  return `${integrationName}:${scope}hash:${await hashObject(body)}`
}

// ============================================================================
// SHARD FALLBACK FOR APP_WEBHOOK EVENT PROCESSING
// ============================================================================

async function processAppEventViaShard(
  runtime: Runtime,
  db: Database,
  params: {
    integrationName: string
    payload: EventPayload
    publicUrl: string
    orgId?: string
    observability?: QueueObservabilityMetadata
  }
): Promise<ProcessAppEventResult> {
  const { integrationName, payload, publicUrl, orgId: targetOrgId } = params
  const verificationRequired = isAppEventVerificationRequired(integrationName)

  const shardKey = getShardBinding(integrationName)
  if (!shardKey) {
    return {
      reply: { status: 400, headers: {}, body: { error: `Integration ${integrationName} does not support app webhooks` } },
      triggersMatched: 0,
    }
  }

  const shardFetcher = runtime.config.shardBindings?.[shardKey]
  if (!shardFetcher) {
    return {
      reply: { status: 503, headers: {}, body: { error: `Shard worker unavailable for ${integrationName}` } },
      triggersMatched: 0,
    }
  }

  const encryptionKey = runtime.config.encryptionKey

  // Resolve webhook secret for verification
  let webhookSecret = ''
  let platformVerified = false
  if (targetOrgId) {
    if (verificationRequired && !encryptionKey) {
      return {
        reply: { status: 500, headers: {}, body: { error: 'Encryption key not configured' } },
        triggersMatched: 0,
      }
    }
    if (verificationRequired) {
      const orgSecret = await getWebhookSecret(db, encryptionKey, targetOrgId, integrationName)
      if (!orgSecret) {
        console.warn(`[AppEvent] No webhook secret configured for ${integrationName}, org ${targetOrgId}`)
        return {
          reply: { status: 401, headers: {}, body: { error: 'No webhook secret configured for this organization' } },
          triggersMatched: 0,
        }
      }
      webhookSecret = orgSecret
    }
  } else {
    const secretKey = `${integrationName.toUpperCase()}_SIGNING_SECRET`
    webhookSecret = runtime.config.signingSecrets?.[secretKey] || ''
  }

  if (targetOrgId && verificationRequired && !webhookSecret) {
    return {
      reply: { status: 401, headers: {}, body: { error: 'No webhook secret configured for this organization' } },
      triggersMatched: 0,
    }
  }

  if (!targetOrgId && verificationRequired && !webhookSecret && !encryptionKey) {
    return {
      reply: { status: 500, headers: {}, body: { error: 'Encryption key not configured' } },
      triggersMatched: 0,
    }
  }

  const appWebhookUrl = targetOrgId
    ? `${publicUrl}/api/v1/app-events/${integrationName}/${targetOrgId}`
    : `${publicUrl}/api/v1/app-events/${integrationName}`

  const shardPayload = {
    headers: payload.headers,
    body: payload.body,
    rawBody: typeof payload.rawBody === 'string' ? payload.rawBody : undefined,
    method: (payload as any).method || 'POST',
    queryParams: payload.queryParams,
  }

  let shardResult
  try {
    shardResult = await processEventViaShard(runtime, shardFetcher, {
      integrationName,
      payload: shardPayload,
      webhookSecret,
      appWebhookUrl,
      publicUrl,
      observability: observabilityContextFromPayload(params.observability),
    })
  } catch (error) {
    console.error(`[AppEvent] Shard event processing failed for ${integrationName}:`, error)
    return {
      reply: { status: 500, headers: {}, body: { error: 'Event processing failed' } },
      triggersMatched: 0,
    }
  }

  // Handle reply (e.g., challenge responses)
  if (shardResult.reply) {
    return {
      reply: { status: shardResult.reply.status || 200, headers: shardResult.reply.headers, body: shardResult.reply.body },
      triggersMatched: 0,
    }
  }

  if (!verificationRequired) {
    platformVerified = true
  } else if (shardResult.verified) {
    platformVerified = true
  } else if (targetOrgId) {
    // Org-specific route failed verification — reject
    return {
      reply: { status: 401, headers: {}, body: { error: 'Invalid signature' } },
      triggersMatched: 0,
    }
  }
  // Platform route without platform secret: platformVerified=false, fall through to per-org verification below

  if (!shardResult.event || !shardResult.identifierValue) {
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
    }
  }

  const { event, identifierValue } = shardResult

  let listeners = await findListeners(db, { appName: integrationName, event, identifierValue })
  if (targetOrgId) {
    listeners = listeners.filter(l => l.orgId === targetOrgId)
  }

  if (listeners.length === 0) {
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  // Phase 2: Per-org verification for platform routes when platform verification didn't pass
  const platformAppWebhookUrl = `${publicUrl}/api/v1/app-events/${integrationName}`
  const inlineJobs: WebhookJobData[] = []

  for (const listener of listeners) {
    if (!targetOrgId && !platformVerified && verificationRequired) {
      if (!encryptionKey) {
        console.warn(`[AppEvent] Cannot verify ${integrationName} for org ${listener.orgId}: encryption key not configured`)
        continue
      }
      const orgSecret = await getWebhookSecret(db, encryptionKey, listener.orgId, integrationName)
      if (!orgSecret) {
        console.warn(`[AppEvent] No webhook secret configured for signed ${integrationName}, org ${listener.orgId}`)
        continue
      }
      try {
        const orgResult = await processEventViaShard(runtime, shardFetcher, {
          integrationName,
          payload: shardPayload,
          webhookSecret: orgSecret,
          appWebhookUrl: platformAppWebhookUrl,
          publicUrl,
          observability: observabilityContextFromPayload(params.observability),
        })
        if (!orgResult.verified) {
          console.warn(`[AppEvent] Invalid org signature for ${integrationName}, org ${listener.orgId} (shard)`)
          continue
        }
      } catch {
        console.warn(`[AppEvent] Shard verification failed for ${integrationName}, org ${listener.orgId}`)
        continue
      }
    }

    inlineJobs.push({
      type: 'WEBHOOK' as const,
      orgId: listener.orgId,
      triggerSourceId: listener.triggerSourceId,
      payload: {
        body: payload.body,
        headers: payload.headers,
        queryParams: payload.queryParams,
      },
      saveSampleData: false,
      httpRequestId: params.observability?.requestId || crypto.randomUUID(),
      observability: params.observability,
    })
  }

  if (!targetOrgId && verificationRequired && !platformVerified && inlineJobs.length === 0) {
    return {
      reply: { status: 401, headers: {}, body: { error: 'Invalid signature' } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  const rawDedupeKey = await extractRawEventDedupeKey(integrationName, payload, targetOrgId)
  const isNewEvent = await tryClaimRawEvent(runtime.cache, rawDedupeKey)
  if (!isNewEvent) {
    return {
      reply: { status: 200, headers: {}, body: { ok: true } },
      triggersMatched: 0,
      event,
      identifierValue,
    }
  }

  return {
    reply: { status: 200, headers: {}, body: { ok: true } },
    triggersMatched: inlineJobs.length,
    event,
    identifierValue,
    inlineJobs,
  }
}
