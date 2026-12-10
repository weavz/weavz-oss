import { Worker } from 'bullmq'
import type { Redis } from 'ioredis'
import type { Runtime } from '@weavz/core/providers'
import { QUEUE_NAMES } from '@api/lib/queue/queues'
import type {
  WebhookJobData,
  WebhookRetryJobData,
  PollingJobData,
  TriggerLifecycleJobData,
  RenewalJobData,
} from '@api/lib/queue/queues'
import { processWebhookJob } from './processors/webhook'
import { processPollingJob } from './processors/polling'
import { processRenewalJob } from './processors/renewal'
import { processTriggerLifecycleJob } from './processors/trigger-lifecycle'
import { deliverWebhook } from '@api/lib/webhooks/delivery'
import { withQueueProcessSpan } from '@api/lib/observability/queue'

export async function processNodeWebhookQueueJob(
  data: WebhookJobData | WebhookRetryJobData,
  runtime: Runtime,
): Promise<void> {
  if (data.type === 'webhook-retry') {
    await deliverWebhook(
      runtime,
      data.deliveryId,
      data.callbackUrl,
      data.eventType,
      data.payload,
      data.headers,
      data.attempt,
      data.observability,
      data.signing,
    )
    return
  }

  await processWebhookJob(data, runtime)
}

/**
 * Start BullMQ Workers for all queues.
 *
 * Each worker processes jobs by delegating to the same processors
 * used by the CF Queue consumer — just different plumbing.
 */
export function startNodeWorkers(runtime: Runtime, redis: Redis): Worker[] {
  const workers: Worker[] = []

  workers.push(
    new Worker(
      QUEUE_NAMES.WEBHOOK,
      async (job) => {
        const data = job.data as WebhookJobData | WebhookRetryJobData
        await withQueueProcessSpan(runtime, QUEUE_NAMES.WEBHOOK, data, () => processNodeWebhookQueueJob(data, runtime))
      },
      { connection: redis.duplicate(), concurrency: 10 }
    )
  )

  workers.push(
    new Worker(
      QUEUE_NAMES.POLLING,
      async (job) => {
        const data = job.data as PollingJobData
        await withQueueProcessSpan(runtime, QUEUE_NAMES.POLLING, data, () => processPollingJob(data, runtime))
      },
      { connection: redis.duplicate(), concurrency: 10 }
    )
  )

  workers.push(
    new Worker(
      QUEUE_NAMES.TRIGGER_LIFECYCLE,
      async (job) => {
        const data = job.data as TriggerLifecycleJobData
        await withQueueProcessSpan(runtime, QUEUE_NAMES.TRIGGER_LIFECYCLE, data, () => processTriggerLifecycleJob(data, runtime))
      },
      { connection: redis.duplicate(), concurrency: 5 }
    )
  )

  workers.push(
    new Worker(
      QUEUE_NAMES.RENEWAL,
      async (job) => {
        const data = job.data as RenewalJobData
        await withQueueProcessSpan(runtime, QUEUE_NAMES.RENEWAL, data, () => processRenewalJob(data, runtime))
      },
      { connection: redis.duplicate(), concurrency: 5 }
    )
  )

  for (const worker of workers) {
    worker.on('failed', (job, error) => {
      console.error(`[Worker] Job ${job?.id} in ${worker.name} failed:`, error.message)
    })
  }

  console.log(`[Worker] Started ${workers.length} BullMQ workers`)
  return workers
}
