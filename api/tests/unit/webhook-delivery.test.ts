import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WEBHOOK_RETRY_DELAYS } from '@weavz/core/billing'
import { buildWebhookSignatureHeader } from '@weavz/core/crypto'
import { deliverWebhook } from '../../src/lib/webhooks/delivery'
import { QUEUE_NAMES } from '../../src/lib/queue/queues'

describe('webhook delivery retries', () => {
  let runtime: any
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

  beforeEach(() => {
    const where = vi.fn().mockResolvedValue(undefined)
    const set = vi.fn(() => ({ where }))
    const update = vi.fn(() => ({ set }))

    runtime = {
      db: { update },
      queue: { send: vi.fn().mockResolvedValue(undefined) },
      config: {},
    }

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => 'temporary outage',
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('schedules retry jobs onto the logical webhook queue', async () => {
    const observability = {
      requestId: 'req_webhook_1',
      traceparent,
      parentSpanId: '00f067aa0ba902b7',
    }

    await deliverWebhook(
      runtime,
      'delivery-1',
      'https://example.com/webhook',
      'trigger.fired',
      { ok: true },
      { 'x-test': 'yes' },
      1,
      observability,
    )

    expect(fetch).toHaveBeenCalledWith('https://example.com/webhook', expect.objectContaining({
      headers: expect.objectContaining({
        'x-test': 'yes',
        'x-request-id': 'req_webhook_1',
        traceparent: expect.stringMatching(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/),
      }),
    }))

    expect(runtime.queue.send).toHaveBeenCalledWith(
      QUEUE_NAMES.WEBHOOK,
      {
        type: 'webhook-retry',
        deliveryId: 'delivery-1',
        callbackUrl: 'https://example.com/webhook',
        eventType: 'trigger.fired',
        payload: { ok: true },
        headers: { 'x-test': 'yes' },
        attempt: 2,
        observability,
      },
      { delaySeconds: WEBHOOK_RETRY_DELAYS[0] },
    )
  })

  it('signs the exact JSON body when a signing secret name is provided', async () => {
    runtime.config.signingSecrets = {
      APPROVAL_WEBHOOK_SIGNING_SECRET: 'approval-secret',
    }
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => 'ok',
    } as Response)

    const payload = { approval: { id: 'apr_1' }, event: 'approval.requested' }
    await deliverWebhook(
      runtime,
      'delivery-2',
      'https://example.com/approval-webhook',
      'approval.requested',
      payload,
      undefined,
      1,
      undefined,
      { secretName: 'APPROVAL_WEBHOOK_SIGNING_SECRET' },
    )

    const headers = vi.mocked(fetch).mock.calls[0][1]?.headers as Record<string, string>
    const timestamp = Number(headers['X-Weavz-Timestamp'])
    expect(timestamp).toBeGreaterThan(0)
    expect(headers['X-Weavz-Signature']).toBe(
      await buildWebhookSignatureHeader('approval-secret', timestamp, JSON.stringify(payload)),
    )
    expect(headers['X-Weavz-Event']).toBe('approval.requested')
  })
})
