import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activityLog,
  addonSubscriptions,
  storeEntries,
  triggerEvents,
  triggerSources,
  usageRecords,
  type TriggerSource,
} from '@weavz/core/db'
import { createMockRuntime } from '../helpers'
import { processWebhookJob } from '../../src/node/workers/processors/webhook'
import { processPollingJob } from '../../src/node/workers/processors/polling'
import { processTriggerLifecycleJob } from '../../src/node/workers/processors/trigger-lifecycle'

const mocks = vi.hoisted(() => ({
  triggerRun: vi.fn(),
  createWebhookDelivery: vi.fn(),
  getIntegrationTrigger: vi.fn(),
  getShardBinding: vi.fn(),
  executeTriggerViaShard: vi.fn(),
}))

vi.mock('@weavz/core/integrations', () => ({
  getIntegrationTrigger: mocks.getIntegrationTrigger,
}))

vi.mock('@api/lib/webhooks/delivery', () => ({
  createWebhookDelivery: mocks.createWebhookDelivery,
}))

vi.mock('@api/lib/shards/shard-router', async (importOriginal) => ({ ...await importOriginal<object>(), getShardBinding: mocks.getShardBinding }))
vi.mock('@api/lib/shards/shard-executor', async (importOriginal) => ({ ...await importOriginal<object>(), executeTriggerViaShard: mocks.executeTriggerViaShard }))

function makeTriggerSource(overrides: Partial<TriggerSource> = {}): TriggerSource {
  return {
    id: '550e8400-e29b-41d4-a716-446655441001',
    orgId: 'org_123',
    triggerType: 'WEBHOOK',
    integrationName: 'slack',
    triggerName: 'new_message',
    webhookPath: 'org_123/slack',
    schedule: null,
    schedulerJobId: null,
    renewalCron: null,
    renewalJobId: null,
    pollingIntervalMinutes: 5,
    lastPolledAt: null,
    simulate: false,
    callbackUrl: 'https://example.com/callback',
    callbackHeaders: null,
    callbackMetadata: null,
    connectionResolve: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as TriggerSource
}

function createProcessorDb(triggerSource: TriggerSource, actionExecutions: number) {
  const inserts: Array<{ table: unknown; value: unknown }> = []
  const updates: unknown[] = []
  const executedSql: unknown[] = []
  const usageRow = { actionExecutions, codeExecutions: 0, sandboxSeconds: 0 }
  const actionLimit = 1_000
  let reservedActions = 0

  const chain = (result: unknown[], table?: unknown) => {
    let selectedTable = table
    const obj: Record<string, any> = {}
    obj.from = (nextTable: unknown) => {
      selectedTable = nextTable
      return obj
    }
    obj.where = () => obj
    obj.limit = () => obj
    obj.set = (value: unknown) => {
      updates.push(value)
      return obj
    }
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.values = (value: unknown) => {
      inserts.push({ table: selectedTable, value })
      return obj
    }
    obj.returning = () => Promise.resolve(result)
    obj.then = (resolve: any, reject: any) => {
      const selectedResult = selectedTable === triggerSources
        ? [triggerSource]
        : selectedTable === usageRecords
          ? [usageRow]
          : selectedTable === addonSubscriptions
            ? []
            : result
      return Promise.resolve(selectedResult).then(resolve, reject)
    }
    return obj
  }

  const db = {
    inserts,
    updates,
    executedSql,
    select: () => chain([]),
    insert: (table: unknown) => chain([], table),
    update: () => chain([]),
    delete: () => chain([]),
    execute: (query: unknown) => {
      executedSql.push(query)
      if (actionExecutions + reservedActions < actionLimit) {
        reservedActions += 1
        return Promise.resolve([{ action_executions: actionExecutions + reservedActions }])
      }
      return Promise.resolve([])
    },
    transaction: async (callback: (tx: any) => Promise<any>) => callback(db),
  } as any

  return db
}

describe('trigger processor billing', () => {
  beforeEach(() => {
    mocks.triggerRun.mockReset()
    mocks.getIntegrationTrigger.mockReset()
    mocks.getIntegrationTrigger.mockResolvedValue({ run: mocks.triggerRun })
    mocks.getShardBinding.mockReset()
    mocks.executeTriggerViaShard.mockReset()
    mocks.createWebhookDelivery.mockReset()
    mocks.createWebhookDelivery.mockResolvedValue({
      deliveryId: 'delivery_123',
      deliveryPromise: Promise.resolve(),
    })
  })

  it('passes the exact raw body to a local integration trigger', async () => {
    const triggerSource = makeTriggerSource()
    const runtime = createMockRuntime()
    runtime.db = createProcessorDb(triggerSource, 0)
    mocks.triggerRun.mockResolvedValue([])
    const rawBody = '{ "event" : "created" }\n'
    await processWebhookJob({
      type: 'WEBHOOK', orgId: triggerSource.orgId, triggerSourceId: triggerSource.id,
      payload: { body: undefined, rawBody, headers: {}, queryParams: {} }, saveSampleData: false,
    }, runtime)
    expect(mocks.triggerRun).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ rawBody, body: { event: 'created' } }) }))
  })

  it('preserves the invalid JSON fallback for a queued webhook', async () => {
    const triggerSource = makeTriggerSource()
    const runtime = createMockRuntime()
    runtime.db = createProcessorDb(triggerSource, 0)
    mocks.triggerRun.mockResolvedValue([])
    const rawBody = '{invalid'
    await processWebhookJob({
      type: 'WEBHOOK', orgId: triggerSource.orgId, triggerSourceId: triggerSource.id,
      payload: { body: undefined, rawBody, headers: {}, queryParams: {} }, saveSampleData: false,
    }, runtime)
    expect(mocks.triggerRun).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ rawBody, body: {} }) }))
  })

  it('accepts legacy parsed-body-only messages during rollout', async () => {
    const triggerSource = makeTriggerSource()
    const runtime = createMockRuntime()
    runtime.db = createProcessorDb(triggerSource, 0)
    mocks.triggerRun.mockResolvedValue([])
    const body = { event: 'legacy' }
    await processWebhookJob({
      type: 'WEBHOOK', orgId: triggerSource.orgId, triggerSourceId: triggerSource.id,
      payload: { body, headers: {}, queryParams: {} }, saveSampleData: false,
    }, runtime)
    expect(mocks.triggerRun).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ body }) }))
  })

  it('passes the exact raw body to a shard integration trigger', async () => {
    const triggerSource = makeTriggerSource()
    const runtime = createMockRuntime()
    runtime.db = createProcessorDb(triggerSource, 0)
    runtime.config = { ...runtime.config, shardBindings: { SHARD_1: { fetch: vi.fn() } } }
    mocks.getIntegrationTrigger.mockResolvedValue(null)
    mocks.getShardBinding.mockReturnValue('SHARD_1')
    mocks.executeTriggerViaShard.mockResolvedValue({ items: [], storeMutations: { puts: [], deletes: [] } })
    const rawBody = '{ "event" : "created" }\n'
    await processWebhookJob({
      type: 'WEBHOOK', orgId: triggerSource.orgId, triggerSourceId: triggerSource.id,
      payload: { body: undefined, rawBody, headers: {}, queryParams: {} }, saveSampleData: false,
    }, runtime)
    expect(mocks.executeTriggerViaShard).toHaveBeenCalledWith(runtime, expect.anything(), expect.objectContaining({ payload: expect.objectContaining({ rawBody, body: { event: 'created' } }) }))
  })

  it('caps webhook deliveries at remaining free action quota', async () => {
    const triggerSource = makeTriggerSource()
    const db = createProcessorDb(triggerSource, 999)
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    await runtime.cache.set(`plan:${triggerSource.orgId}`, 'free', 60)

    mocks.triggerRun.mockResolvedValue([
      { _dedupe_key: 'a', value: 1 },
      { _dedupe_key: 'b', value: 2 },
      { _dedupe_key: 'c', value: 3 },
    ])

    await processWebhookJob({
      type: 'WEBHOOK',
      orgId: triggerSource.orgId,
      triggerSourceId: triggerSource.id,
      payload: { body: {}, headers: {}, queryParams: {} },
      saveSampleData: false,
      httpRequestId: 'request_123',
    }, runtime)

    expect(mocks.createWebhookDelivery).toHaveBeenCalledTimes(1)
    expect(db.executedSql).toHaveLength(2)
    const activity = db.inserts
      .filter((insert: any) => insert.table === activityLog)
      .map((insert: any) => insert.value)
    expect(activity.at(-1)?.metadata).toMatchObject({
      itemCount: 1,
      receivedCount: 3,
      deliveredCount: 1,
      quotaBlocked: true,
    })
    expect(db.inserts.some((insert: any) => insert.table === triggerEvents)).toBe(false)
  })

  it('caps polling deliveries at remaining free action quota', async () => {
    const triggerSource = makeTriggerSource({ triggerType: 'POLLING' })
    const db = createProcessorDb(triggerSource, 999)
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config = { ...runtime.config, stripeSecretKey: 'sk_test_dummy' }
    await runtime.cache.set(`plan:${triggerSource.orgId}`, 'free', 60)

    mocks.triggerRun.mockResolvedValue([
      { _dedupe_key: 'a', value: 1 },
      { _dedupe_key: 'b', value: 2 },
      { _dedupe_key: 'c', value: 3 },
    ])

    await processPollingJob({
      type: 'POLLING',
      orgId: triggerSource.orgId,
      triggerSourceId: triggerSource.id,
      integrationName: triggerSource.integrationName,
      triggerName: triggerSource.triggerName,
    }, runtime)

    expect(mocks.createWebhookDelivery).toHaveBeenCalledTimes(1)
    expect(db.executedSql).toHaveLength(2)
    expect(db.updates).toHaveLength(1)
    const activity = db.inserts
      .filter((insert: any) => insert.table === activityLog)
      .map((insert: any) => insert.value)
    expect(activity.at(-1)?.metadata).toMatchObject({
      itemCount: 1,
      receivedCount: 3,
      deliveredCount: 1,
      quotaBlocked: true,
    })
  })

  it('routes node-native polling triggers through native executor and strips internal dedupe keys', async () => {
    const triggerSource = makeTriggerSource({
      triggerType: 'POLLING',
      integrationName: 'imap',
      triggerName: 'new_email',
      callbackUrl: 'https://example.com/native-callback',
      callbackMetadata: { triggerInput: { mailbox: 'INBOX' } },
    })
    const db = createProcessorDb(triggerSource, 0)
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    let capturedBody: any = null
    runtime.config.nativeExecutorBinding = {
      async fetch(request: Request) {
        capturedBody = await request.json()
        return Response.json({
          success: true,
          items: [{ _dedupe_key: 'INBOX:7', uid: 7, subject: 'Hello' }],
          storeMutations: { puts: [{ key: 'lastPoll', value: 1234 }], deletes: [] },
          duration: 5,
        })
      },
    }
    mocks.getIntegrationTrigger.mockResolvedValueOnce(null)

    await processPollingJob({
      type: 'POLLING',
      orgId: triggerSource.orgId,
      triggerSourceId: triggerSource.id,
      integrationName: triggerSource.integrationName,
      triggerName: triggerSource.triggerName,
    }, runtime)

    expect(capturedBody).toMatchObject({
      integrationName: 'imap',
      triggerName: 'new_email',
      hookType: 'run',
      propsValue: { mailbox: 'INBOX' },
      storeEntries: {},
      orgId: triggerSource.orgId,
      flowId: triggerSource.id,
    })
    expect(mocks.createWebhookDelivery).toHaveBeenCalledTimes(1)
    expect(mocks.createWebhookDelivery.mock.calls[0][1].payload.data).toEqual({ uid: 7, subject: 'Hello' })
    expect(db.inserts.some((insert: any) => insert.table === storeEntries && insert.value.key === 'lastPoll')).toBe(true)
  })

  it('rejects polling jobs whose queued org does not match the trigger source org', async () => {
    const triggerSource = makeTriggerSource({
      triggerType: 'POLLING',
      integrationName: 'imap',
      triggerName: 'new_email',
    })
    const db = createProcessorDb(triggerSource, 0)
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    let calledNative = false
    runtime.config.nativeExecutorBinding = {
      async fetch() {
        calledNative = true
        return Response.json({ success: true, items: [], storeMutations: { puts: [], deletes: [] }, duration: 0 })
      },
    }

    await processPollingJob({
      type: 'POLLING',
      orgId: 'other_org',
      triggerSourceId: triggerSource.id,
      integrationName: triggerSource.integrationName,
      triggerName: triggerSource.triggerName,
    }, runtime)

    expect(calledNative).toBe(false)
    expect(mocks.getIntegrationTrigger).not.toHaveBeenCalled()
    expect(mocks.createWebhookDelivery).not.toHaveBeenCalled()
    expect(db.updates).toHaveLength(0)
  })

  it('rejects lifecycle jobs whose queued org does not match the trigger source org', async () => {
    const triggerSource = makeTriggerSource({
      triggerType: 'POLLING',
      integrationName: 'imap',
      triggerName: 'new_email',
    })
    const db = createProcessorDb(triggerSource, 0)
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    let calledNative = false
    runtime.config.nativeExecutorBinding = {
      async fetch() {
        calledNative = true
        return Response.json({ success: true, storeMutations: { puts: [], deletes: [] }, duration: 0 })
      },
    }

    await processTriggerLifecycleJob({
      type: 'ENABLE',
      orgId: 'other_org',
      triggerSourceId: triggerSource.id,
    }, runtime)

    expect(calledNative).toBe(false)
    expect(mocks.getIntegrationTrigger).not.toHaveBeenCalled()
    expect(db.updates).toHaveLength(0)
  })
})
