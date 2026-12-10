import type { SchedulerProvider } from '../types'
import { Queue } from 'bullmq'
import type Redis from 'ioredis'

export function createNodeSchedulerProvider(redis: Redis): SchedulerProvider {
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
    async upsertRepeatingJob(params: {
      jobId: string
      queueName: string
      data: unknown
      cronExpression: string
      timezone?: string
    }): Promise<void> {
      const queue = getQueue(params.queueName)
      await queue.upsertJobScheduler(
        params.jobId,
        {
          pattern: params.cronExpression,
          ...(params.timezone ? { tz: params.timezone } : {}),
        },
        {
          data: params.data,
        }
      )
    },

    async removeRepeatingJob(jobId: string): Promise<void> {
      for (const queue of queues.values()) {
        try {
          await queue.removeJobScheduler(jobId)
        } catch {
          // Job scheduler not found in this queue
        }
      }
    },
  }
}
