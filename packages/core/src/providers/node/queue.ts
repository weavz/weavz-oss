import type { QueueProvider } from '../types'
import { Queue } from 'bullmq'
import type Redis from 'ioredis'

export interface CloseableQueueProvider extends QueueProvider {
  close(): Promise<void>
}

export function createNodeQueueProvider(redis: Redis): CloseableQueueProvider {
  const queues = new Map<string, Queue>()

  function getQueue(queueName: string): Queue {
    let queue = queues.get(queueName)
    if (!queue) {
      queue = new Queue(queueName, { connection: redis.duplicate() })
      queues.set(queueName, queue)
    }
    return queue
  }

  return {
    async send(queueName: string, data: unknown, options?: { delaySeconds?: number }): Promise<void> {
      const queue = getQueue(queueName)
      await queue.add(queueName, data, {
        ...(options?.delaySeconds ? { delay: options.delaySeconds * 1000 } : {}),
      })
    },
    async close(): Promise<void> {
      await Promise.all(
        Array.from(queues.values()).map((q) => q.close())
      )
      queues.clear()
    },
  }
}
