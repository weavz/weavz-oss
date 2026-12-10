import type { Runtime } from '@weavz/core/providers'
import { QUEUE_NAMES } from './lib/queue/queues'
import type {
  WebhookJobData,
  PollingJobData,
  TriggerLifecycleJobData,
  RenewalJobData,
  WebhookRetryJobData,
  JobData,
} from './lib/queue/queues'
import { processWebhookJob } from './node/workers/processors/webhook'
import { processPollingJob } from './node/workers/processors/polling'
import { processRenewalJob } from './node/workers/processors/renewal'
import { processTriggerLifecycleJob } from './node/workers/processors/trigger-lifecycle'
import { deliverWebhook } from './lib/webhooks/delivery'
import { withQueueProcessSpan } from './lib/observability/queue'

/**
 * CF Queue batch consumer
 *
 * Routes messages to the correct processor based on queue name.
 */
export async function handleQueueBatch(
  batch: MessageBatch,
  runtime: Runtime
): Promise<void> {
  // CF queue names include environment prefix (e.g. 'weavz-dev-webhook-triggers')
  // so we use includes() instead of === to match the queue name suffix.
  const q = batch.queue

  for (const message of batch.messages) {
    const body = message.body as JobData
    try {
      await withQueueProcessSpan(runtime, q, body, async () => {
        if (q.includes(QUEUE_NAMES.WEBHOOK) && !q.includes(QUEUE_NAMES.RENEWAL)) {
          // 'webhook-triggers' matches but NOT 'webhook-renewal'
          if ('type' in body && body.type === 'webhook-retry') {
            const retryJob = body as WebhookRetryJobData
            await deliverWebhook(
              runtime,
              retryJob.deliveryId,
              retryJob.callbackUrl,
              retryJob.eventType,
              retryJob.payload,
              retryJob.headers,
              retryJob.attempt,
              retryJob.observability,
              retryJob.signing,
            )
          } else {
            await processWebhookJob(body as WebhookJobData, runtime)
          }
        } else if (q.includes(QUEUE_NAMES.POLLING)) {
          await processPollingJob(body as PollingJobData, runtime)
        } else if (q.includes(QUEUE_NAMES.TRIGGER_LIFECYCLE)) {
          await processTriggerLifecycleJob(body as TriggerLifecycleJobData, runtime)
        } else if (q.includes(QUEUE_NAMES.RENEWAL)) {
          await processRenewalJob(body as RenewalJobData, runtime)
        } else {
          console.error(`Unknown queue: ${batch.queue}`)
        }
      })
      message.ack()
    } catch (error) {
      console.error(`[Queue] Error processing ${batch.queue} message:`, error)
      message.retry()
    }
  }
}
