import { describe, it, expect } from 'vitest'
import { handleScheduled } from '../../src/scheduled-handler'
import { createMockRuntime, createMockQueue } from '../helpers'

/**
 * Tests for polling interval enforcement in the ACTUAL scheduled-handler.ts.
 *
 * handleScheduled runs three sequential DB queries (POLLING, RENEWAL, SCHEDULE).
 * We use a sequential mock DB to return our test trigger only for the POLLING
 * query and empty arrays for RENEWAL + SCHEDULE to isolate the interval logic.
 */

function createScheduledEvent(): ScheduledEvent {
  return {
    scheduledTime: Date.now(),
    cron: '* * * * *',
    noRetry: () => {},
  } as unknown as ScheduledEvent
}

/**
 * Creates a mock DB where each select() call returns a different result
 * from the provided array (in order). This isolates each query in handleScheduled.
 */
function createSequentialMockDb(selectResults: unknown[][]) {
  let selectCallCount = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.orderBy = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }
  return {
    select: () => {
      const idx = selectCallCount++
      return chain(selectResults[idx] || [])
    },
    insert: () => chain([]),
    delete: () => chain([]),
    update: () => chain([]),
  } as any
}

function makeTriggerSource(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'trigger-1',
    orgId: 'org-1',
    triggerType: 'POLLING',
    integrationName: 'test',
    triggerName: 'test_trigger',
    simulate: false,
    pollingIntervalMinutes: null,
    lastPolledAt: null,
    webhookPath: null,
    schedulerJobId: null,
    renewalCron: null,
    ...overrides,
  }
}

describe('Polling interval enforcement (handleScheduled)', () => {
  // handleScheduled does 3 queries: POLLING, RENEWAL, SCHEDULE.
  // We return our trigger only in the POLLING query (index 0).

  it('should skip trigger when lastPolledAt is within interval', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [makeTriggerSource({
        pollingIntervalMinutes: 5,
        lastPolledAt: new Date(Date.now() - 2 * 60 * 1000), // 2 minutes ago
      })],
      [], // no renewal sources
      [], // no schedule sources
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(0)
  })

  it('should enqueue trigger when lastPolledAt exceeds interval', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [makeTriggerSource({
        pollingIntervalMinutes: 5,
        lastPolledAt: new Date(Date.now() - 6 * 60 * 1000), // 6 minutes ago
      })],
      [],
      [],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(1)
    expect((pollingJobs[0].data as any).triggerSourceId).toBe('trigger-1')
  })

  it('should always enqueue when lastPolledAt is null (first poll)', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [makeTriggerSource({
        pollingIntervalMinutes: 5,
        lastPolledAt: null,
      })],
      [],
      [],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(1)
  })

  it('should default to 1-minute interval when pollingIntervalMinutes is null', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [makeTriggerSource({
        pollingIntervalMinutes: null,
        lastPolledAt: new Date(Date.now() - 30 * 1000), // 30 seconds ago
      })],
      [],
      [],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(0)
  })

  it('should enqueue at exact interval boundary', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [makeTriggerSource({
        pollingIntervalMinutes: 5,
        lastPolledAt: new Date(Date.now() - 5 * 60 * 1000), // exactly 5 minutes ago
      })],
      [],
      [],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(1)
  })

  it('should enqueue renewal sources onto the renewal queue', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [],
      [makeTriggerSource({
        id: 'renewal-trigger-1',
        integrationName: 'gmail',
        triggerName: 'new_email',
        renewalCron: '0 0 * * *',
      })],
      [],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const renewalJobs = queue.sent.filter(j => j.queueName === 'webhook-renewal')
    expect(renewalJobs.length).toBe(1)
    expect(renewalJobs[0].data).toMatchObject({
      type: 'RENEWAL',
      orgId: 'org-1',
      triggerSourceId: 'renewal-trigger-1',
      integrationName: 'gmail',
      triggerName: 'new_email',
    })
  })

  it('should enqueue schedule trigger sources onto the polling queue', async () => {
    const queue = createMockQueue()
    const runtime = createMockRuntime()
    runtime.queue = queue
    runtime.db = createSequentialMockDb([
      [],
      [],
      [makeTriggerSource({
        id: 'schedule-trigger-1',
        triggerType: 'SCHEDULE',
        integrationName: 'datetime',
        triggerName: 'every_hour',
      })],
    ])

    await handleScheduled(createScheduledEvent(), runtime)

    const pollingJobs = queue.sent.filter(j => j.queueName === 'polling-triggers')
    expect(pollingJobs.length).toBe(1)
    expect(pollingJobs[0].data).toMatchObject({
      type: 'POLLING',
      orgId: 'org-1',
      triggerSourceId: 'schedule-trigger-1',
      integrationName: 'datetime',
      triggerName: 'every_hour',
    })
  })
})
