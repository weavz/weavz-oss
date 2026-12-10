import { beforeEach, describe, expect, it, vi } from 'vitest'
import { processNodeWebhookQueueJob } from '../../src/node/workers/node-workers'
import { processWebhookJob } from '../../src/node/workers/processors/webhook'
import { deliverWebhook } from '../../src/lib/webhooks/delivery'

vi.mock('../../src/node/workers/processors/webhook', () => ({
  processWebhookJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../src/lib/webhooks/delivery', () => ({
  deliverWebhook: vi.fn().mockResolvedValue(undefined),
}))

describe('Node BullMQ webhook worker routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('routes normal webhook jobs to the trigger processor', async () => {
    const runtime = {} as any
    const job = {
      type: 'WEBHOOK' as const,
      orgId: 'org_123',
      triggerSourceId: 'trigger_123',
      payload: { body: {}, headers: {}, queryParams: {} },
      saveSampleData: false,
    }

    await processNodeWebhookQueueJob(job, runtime)

    expect(processWebhookJob).toHaveBeenCalledWith(job, runtime)
    expect(deliverWebhook).not.toHaveBeenCalled()
  })

  it('routes webhook retry jobs to the delivery retry processor', async () => {
    const runtime = {} as any
    const job = {
      type: 'webhook-retry' as const,
      deliveryId: 'delivery-1',
      callbackUrl: 'https://example.com/webhook',
      eventType: 'trigger.fired',
      payload: { ok: true },
      headers: { 'x-test': 'yes' },
      attempt: 2,
    }

    await processNodeWebhookQueueJob(job, runtime)

    expect(deliverWebhook).toHaveBeenCalledWith(
      runtime,
      'delivery-1',
      'https://example.com/webhook',
      'trigger.fired',
      { ok: true },
      { 'x-test': 'yes' },
      2,
      undefined,
      undefined,
    )
    expect(processWebhookJob).not.toHaveBeenCalled()
  })
})
