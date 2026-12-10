import type { Runtime } from '@weavz/core/providers'
import type { QueueObservabilityMetadata } from '../queue/queues'
import { createObservabilityContext } from '@weavz/core/observability'
import { cacheObservabilityContextForPayload, observabilityContextFromPayload, observabilityPayload } from './propagation'
import { recordOperationSpan } from './spans'

interface ObservableQueueJob {
  type?: string
  observability?: QueueObservabilityMetadata
}

function queueJobType(jobData: unknown): string {
  if (!jobData || typeof jobData !== 'object') return 'unknown'
  const type = (jobData as ObservableQueueJob).type
  return typeof type === 'string' ? type : 'unknown'
}

export async function withQueueProcessSpan<T>(
  runtime: Runtime,
  queueName: string,
  jobData: unknown,
  operation: () => Promise<T>,
): Promise<T> {
  const observability = jobData && typeof jobData === 'object'
    ? (jobData as ObservableQueueJob).observability
    : undefined
  const context = observabilityContextFromPayload(observability) || createObservabilityContext(undefined, true)

  if (jobData && typeof jobData === 'object' && !(jobData as ObservableQueueJob).observability) {
    const metadata = observabilityPayload(context)
    const job = jobData as ObservableQueueJob
    job.observability = metadata
    cacheObservabilityContextForPayload(metadata, context)
  }

  const startedAt = Date.now()

  try {
    const result = await operation()
    recordOperationSpan({
      runtime,
      context,
      name: 'weavz.queue.process',
      startedAt,
      attributes: {
        'queue.name': queueName,
        'queue.job_type': queueJobType(jobData),
      },
      alwaysExport: true,
      useContextSpan: true,
    })
    return result
  } catch (error) {
    recordOperationSpan({
      runtime,
      context,
      name: 'weavz.queue.process',
      startedAt,
      attributes: {
        'queue.name': queueName,
        'queue.job_type': queueJobType(jobData),
      },
      error,
      alwaysExport: true,
      useContextSpan: true,
    })
    throw error
  }
}
