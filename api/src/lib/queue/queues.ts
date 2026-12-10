import type { Runtime } from '@weavz/core/providers'
import type { TriggerSource } from '@weavz/core/db'

/**
 * Queue Names & Job Types + Submission Helpers
 *
 * All helpers take a Runtime and use runtime.queue.send().
 */

// ============================================================================
// QUEUE NAMES (for routing in the batch consumer)
// ============================================================================

export const QUEUE_NAMES = {
  WEBHOOK: 'webhook-triggers',
  POLLING: 'polling-triggers',
  RENEWAL: 'webhook-renewal',
  TRIGGER_LIFECYCLE: 'trigger-lifecycle',
} as const

export interface QueueObservabilityMetadata {
  requestId?: string
  traceparent?: string
  parentSpanId?: string
}

// ============================================================================
// JOB DATA TYPES
// ============================================================================

export interface WebhookJobData {
  type: 'WEBHOOK'
  orgId: string
  triggerSourceId: string
  payload: {
    body: unknown
    headers: Record<string, string>
    queryParams: Record<string, string>
    rawBody?: string
  }
  saveSampleData: boolean
  httpRequestId?: string
  observability?: QueueObservabilityMetadata
}

export interface PollingJobData {
  type: 'POLLING'
  orgId: string
  triggerSourceId: string
  integrationName: string
  triggerName: string
  observability?: QueueObservabilityMetadata
}

export interface RenewalJobData {
  type: 'RENEWAL'
  orgId: string
  triggerSourceId: string
  integrationName: string
  triggerName: string
  observability?: QueueObservabilityMetadata
}

export interface TriggerLifecycleJobData {
  type: 'ENABLE' | 'DISABLE' | 'TEST' | 'HANDSHAKE'
  orgId: string
  triggerSourceId: string
  triggerSource?: TriggerSource
  saveSampleData?: boolean
  webhookPayload?: {
    body: unknown
    headers: Record<string, string>
    queryParams: Record<string, string>
    rawBody?: string
  }
  observability?: QueueObservabilityMetadata
}

export interface WebhookRetryJobData {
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

export type JobData =
  | WebhookJobData
  | PollingJobData
  | RenewalJobData
  | TriggerLifecycleJobData
  | WebhookRetryJobData

// ============================================================================
// JOB SUBMISSION HELPERS
// ============================================================================

export async function addWebhookJob(
  runtime: Runtime,
  data: Omit<WebhookJobData, 'type'>
): Promise<void> {
  await runtime.queue.send(QUEUE_NAMES.WEBHOOK, { type: 'WEBHOOK', ...data } satisfies WebhookJobData)
}

export async function addPollingJob(
  runtime: Runtime,
  data: Omit<PollingJobData, 'type'>
): Promise<void> {
  await runtime.queue.send(QUEUE_NAMES.POLLING, { type: 'POLLING', ...data } satisfies PollingJobData)
}

export async function addTriggerLifecycleJob(
  runtime: Runtime,
  data: Omit<TriggerLifecycleJobData, 'type'> & { type: TriggerLifecycleJobData['type'] }
): Promise<void> {
  await runtime.queue.send(QUEUE_NAMES.TRIGGER_LIFECYCLE, data satisfies TriggerLifecycleJobData)
}

export async function addRenewalJob(
  runtime: Runtime,
  data: Omit<RenewalJobData, 'type'>
): Promise<void> {
  await runtime.queue.send(QUEUE_NAMES.RENEWAL, { type: 'RENEWAL', ...data } satisfies RenewalJobData)
}
