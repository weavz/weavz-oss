import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleQueueBatch } from '../../src/queue-handler'
import { processWebhookJob } from '../../src/node/workers/processors/webhook'
import { processPollingJob } from '../../src/node/workers/processors/polling'
import { processRenewalJob } from '../../src/node/workers/processors/renewal'
import { processTriggerLifecycleJob } from '../../src/node/workers/processors/trigger-lifecycle'
import { deliverWebhook } from '../../src/lib/webhooks/delivery'

vi.mock('../../src/node/workers/processors/webhook', () => ({
  processWebhookJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../src/node/workers/processors/polling', () => ({
  processPollingJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../src/node/workers/processors/renewal', () => ({
  processRenewalJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../src/node/workers/processors/trigger-lifecycle', () => ({
  processTriggerLifecycleJob: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../src/lib/webhooks/delivery', () => ({
  deliverWebhook: vi.fn().mockResolvedValue(undefined),
}))

function mockMessage(body: unknown) {
  return {
    body,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function mockBatch(queue: string, messages: Array<ReturnType<typeof mockMessage>>) {
  return { queue, messages } as unknown as MessageBatch
}

describe('Cloudflare queue batch handler', () => {
  const runtime = { config: {} } as any

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('routes queue messages by queue suffix and acknowledges successful processing', async () => {
    const webhook = mockMessage({
      type: 'WEBHOOK',
      orgId: 'org_1',
      triggerSourceId: 'trigger_1',
      payload: { body: {}, headers: {}, queryParams: {} },
      saveSampleData: false,
    })
    const polling = mockMessage({
      type: 'POLLING',
      orgId: 'org_1',
      triggerSourceId: 'trigger_1',
      integrationName: 'rss',
      triggerName: 'new_item',
    })
    const lifecycle = mockMessage({
      type: 'ENABLE',
      orgId: 'org_1',
      triggerSourceId: 'trigger_1',
    })
    const renewal = mockMessage({
      type: 'RENEWAL',
      orgId: 'org_1',
      triggerSourceId: 'trigger_1',
      integrationName: 'gmail',
      triggerName: 'new_email',
    })

    await handleQueueBatch(mockBatch('weavz-dev-webhook-triggers', [webhook]), runtime)
    await handleQueueBatch(mockBatch('weavz-dev-polling-triggers', [polling]), runtime)
    await handleQueueBatch(mockBatch('weavz-dev-trigger-lifecycle', [lifecycle]), runtime)
    await handleQueueBatch(mockBatch('weavz-dev-webhook-renewal', [renewal]), runtime)

    expect(processWebhookJob).toHaveBeenCalledWith(webhook.body, runtime)
    expect(processPollingJob).toHaveBeenCalledWith(polling.body, runtime)
    expect(processTriggerLifecycleJob).toHaveBeenCalledWith(lifecycle.body, runtime)
    expect(processRenewalJob).toHaveBeenCalledWith(renewal.body, runtime)

    for (const message of [webhook, polling, lifecycle, renewal]) {
      expect(message.ack).toHaveBeenCalledTimes(1)
      expect(message.retry).not.toHaveBeenCalled()
    }
  })

  it('routes webhook retry jobs to the webhook delivery retry processor', async () => {
    const retry = mockMessage({
      type: 'webhook-retry',
      deliveryId: 'delivery_1',
      callbackUrl: 'https://example.com/webhook',
      eventType: 'trigger.fired',
      payload: { ok: true },
      headers: { 'x-test': 'yes' },
      attempt: 3,
      observability: { requestId: 'req_1' },
    })

    await handleQueueBatch(mockBatch('weavz-dev-webhook-triggers', [retry]), runtime)

    expect(deliverWebhook).toHaveBeenCalledWith(
      runtime,
      'delivery_1',
      'https://example.com/webhook',
      'trigger.fired',
      { ok: true },
      { 'x-test': 'yes' },
      3,
      { requestId: 'req_1' },
      undefined,
    )
    expect(processWebhookJob).not.toHaveBeenCalled()
    expect(retry.ack).toHaveBeenCalledTimes(1)
    expect(retry.retry).not.toHaveBeenCalled()
  })

  it('retries failed queue messages without acknowledging them', async () => {
    vi.mocked(processPollingJob).mockRejectedValueOnce(new Error('poll failed'))
    const polling = mockMessage({
      type: 'POLLING',
      orgId: 'org_1',
      triggerSourceId: 'trigger_1',
      integrationName: 'rss',
      triggerName: 'new_item',
    })

    await handleQueueBatch(mockBatch('weavz-dev-polling-triggers', [polling]), runtime)

    expect(polling.ack).not.toHaveBeenCalled()
    expect(polling.retry).toHaveBeenCalledTimes(1)
  })
})
