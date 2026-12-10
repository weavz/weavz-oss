import { describe, expect, it } from 'vitest'
import type { TriggerSource } from '@weavz/core/db'
import { disableTrigger } from '../../src/lib/triggers/trigger-source'
import { QUEUE_NAMES } from '../../src/lib/queue/queues'
import { createMockRuntime } from '../helpers'

function makeTriggerSource(): TriggerSource {
  return {
    id: crypto.randomUUID(),
    orgId: 'org_123',
    triggerType: 'WEBHOOK',
    integrationName: 'slack',
    triggerName: 'new_message',
    webhookPath: 'org_123/token',
    schedule: null,
    schedulerJobId: null,
    renewalCron: null,
    renewalJobId: null,
    pollingIntervalMinutes: null,
    lastPolledAt: null,
    simulate: false,
    callbackUrl: 'https://example.com/callback',
    callbackHeaders: null,
    callbackMetadata: { triggerInput: { channel: 'alerts' } },
    connectionResolve: { externalId: 'conn_123', workspaceId: 'workspace_123' },
    createdAt: new Date(),
    updatedAt: new Date(),
  } as TriggerSource
}

describe('disableTrigger', () => {
  it('queues a DISABLE lifecycle job with a trigger snapshot before deleting the row', async () => {
    const triggerSource = makeTriggerSource()
    const runtime = createMockRuntime({ selectResult: [triggerSource] })
    const observability = {
      requestId: 'req_disable_1',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    }

    await disableTrigger(runtime.db, runtime, triggerSource.id, observability)

    const sent = (runtime.queue as any).sent
    expect(sent).toHaveLength(1)
    expect(sent[0].queueName).toBe(QUEUE_NAMES.TRIGGER_LIFECYCLE)
    expect(sent[0].data).toMatchObject({
      type: 'DISABLE',
      orgId: triggerSource.orgId,
      triggerSourceId: triggerSource.id,
      triggerSource: {
        id: triggerSource.id,
        callbackMetadata: { triggerInput: { channel: 'alerts' } },
        connectionResolve: { externalId: 'conn_123', workspaceId: 'workspace_123' },
      },
      observability,
    })
  })
})
