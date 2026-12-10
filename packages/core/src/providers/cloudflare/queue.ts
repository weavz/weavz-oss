import type { QueueProvider } from '../types'

export interface CfQueueBindings {
  WEBHOOK_QUEUE: Queue
  POLLING_QUEUE: Queue
  LIFECYCLE_QUEUE: Queue
  RENEWAL_QUEUE: Queue
}

const QUEUE_NAME_MAP: Record<string, keyof CfQueueBindings> = {
  'webhook-triggers': 'WEBHOOK_QUEUE',
  'polling-triggers': 'POLLING_QUEUE',
  'trigger-lifecycle': 'LIFECYCLE_QUEUE',
  'webhook-renewal': 'RENEWAL_QUEUE',
}

export function createCfQueueProvider(bindings: CfQueueBindings): QueueProvider {
  return {
    async send(queueName: string, data: unknown, options?: { delaySeconds?: number }): Promise<void> {
      const bindingKey = QUEUE_NAME_MAP[queueName]
      if (!bindingKey) {
        throw new Error(`Unknown queue: ${queueName}. Valid queues: ${Object.keys(QUEUE_NAME_MAP).join(', ')}`)
      }
      const queue = bindings[bindingKey]
      await queue.send(data as MessageSendRequest<unknown>, {
        delaySeconds: options?.delaySeconds,
      })
    },
  }
}
