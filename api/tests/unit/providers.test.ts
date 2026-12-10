import { describe, it, expect, beforeEach } from 'vitest'
import type {
  QueueProvider,
  CacheProvider,
  StorageProvider,
  SchedulerProvider,
  Runtime,
  RuntimeConfig,
} from '@weavz/core/providers'
import {
  createMockCache,
  createMockStorage,
  createMockQueue,
  createMockScheduler,
} from '../helpers'

describe('CacheProvider Interface', () => {
  let cache: CacheProvider

  beforeEach(() => { cache = createMockCache() })

  it('get returns null for missing key', async () => {
    expect(await cache.get('nonexistent')).toBeNull()
  })

  it('set + get roundtrip', async () => {
    await cache.set('key1', 'value1', 60)
    expect(await cache.get('key1')).toBe('value1')
  })

  it('set overwrites existing value', async () => {
    await cache.set('key1', 'v1', 60)
    await cache.set('key1', 'v2', 60)
    expect(await cache.get('key1')).toBe('v2')
  })

  it('setNx returns true for new key', async () => {
    const result = await cache.setNx('unique', 'val', 60)
    expect(result).toBe(true)
    expect(await cache.get('unique')).toBe('val')
  })

  it('setNx returns false for existing key', async () => {
    await cache.setNx('existing', 'first', 60)
    const result = await cache.setNx('existing', 'second', 60)
    expect(result).toBe(false)
    expect(await cache.get('existing')).toBe('first')
  })

  it('delete removes key', async () => {
    await cache.set('key1', 'val', 60)
    await cache.delete('key1')
    expect(await cache.get('key1')).toBeNull()
  })

  it('expired keys return null', async () => {
    await cache.set('ephemeral', 'val', 1)
    expect(await cache.get('ephemeral')).toBe('val')
    await new Promise((r) => setTimeout(r, 1100))
    expect(await cache.get('ephemeral')).toBeNull()
  })

  it('setNx succeeds on expired key', async () => {
    await cache.setNx('temp', 'old', 1)
    await new Promise((r) => setTimeout(r, 1100))
    const result = await cache.setNx('temp', 'new', 60)
    expect(result).toBe(true)
    expect(await cache.get('temp')).toBe('new')
  })
})

describe('StorageProvider Interface', () => {
  let storage: StorageProvider

  beforeEach(() => { storage = createMockStorage() })

  it('get returns null for missing key', async () => {
    expect(await storage.get('nonexistent')).toBeNull()
  })

  it('put + get roundtrip with string', async () => {
    await storage.put('key1', 'hello world', 'text/plain')
    const result = await storage.get('key1')
    expect(result).not.toBeNull()
    expect(new TextDecoder().decode(result!)).toBe('hello world')
  })

  it('put + get roundtrip with Uint8Array', async () => {
    const data = new Uint8Array([1, 2, 3, 4, 5])
    await storage.put('binary', data, 'application/octet-stream')
    const result = await storage.get('binary')
    expect(result).not.toBeNull()
    expect(new Uint8Array(result!)).toEqual(data)
  })

  it('delete removes file', async () => {
    await storage.put('temp', 'data')
    await storage.delete('temp')
    expect(await storage.get('temp')).toBeNull()
  })

  it('overwrite replaces file content', async () => {
    await storage.put('file', 'v1')
    await storage.put('file', 'v2')
    const result = await storage.get('file')
    expect(new TextDecoder().decode(result!)).toBe('v2')
  })
})

describe('QueueProvider Interface', () => {
  it('send records queue name and data', async () => {
    const queue = createMockQueue()
    await queue.send('test-queue', { type: 'TEST', data: 123 })
    expect(queue.sent).toHaveLength(1)
    expect(queue.sent[0].queueName).toBe('test-queue')
    expect(queue.sent[0].data).toEqual({ type: 'TEST', data: 123 })
  })

  it('send forwards delay options', async () => {
    const queue = createMockQueue()
    await queue.send('delayed-queue', { x: 1 }, { delaySeconds: 30 })
    expect(queue.sent[0].options?.delaySeconds).toBe(30)
  })

  it('supports multiple queues', async () => {
    const queue = createMockQueue()
    await queue.send('queue-a', { a: 1 })
    await queue.send('queue-b', { b: 2 })
    await queue.send('queue-a', { a: 3 })
    expect(queue.sent).toHaveLength(3)
    expect(queue.sent.filter((s) => s.queueName === 'queue-a')).toHaveLength(2)
  })
})

describe('SchedulerProvider Interface', () => {
  it('upsertRepeatingJob stores job', async () => {
    const scheduler = createMockScheduler()
    await scheduler.upsertRepeatingJob({
      jobId: 'polling:abc', queueName: 'polling-triggers',
      data: { triggerSourceId: 'abc' }, cronExpression: '*/5 * * * *',
    })
    expect(scheduler.jobs.has('polling:abc')).toBe(true)
  })

  it('upsertRepeatingJob updates existing job', async () => {
    const scheduler = createMockScheduler()
    await scheduler.upsertRepeatingJob({
      jobId: 'job1', queueName: 'q', data: { v: 1 }, cronExpression: '*/5 * * * *',
    })
    await scheduler.upsertRepeatingJob({
      jobId: 'job1', queueName: 'q', data: { v: 2 }, cronExpression: '*/10 * * * *',
    })
    expect(scheduler.jobs.size).toBe(1)
  })

  it('removeRepeatingJob deletes job', async () => {
    const scheduler = createMockScheduler()
    await scheduler.upsertRepeatingJob({
      jobId: 'doomed', queueName: 'q', data: {}, cronExpression: '* * * * *',
    })
    await scheduler.removeRepeatingJob('doomed')
    expect(scheduler.jobs.has('doomed')).toBe(false)
  })

  it('removeRepeatingJob is no-op for missing job', async () => {
    const scheduler = createMockScheduler()
    await scheduler.removeRepeatingJob('nonexistent')
    expect(scheduler.jobs.size).toBe(0)
  })
})

describe('Runtime assembly', () => {
  it('should assemble a complete Runtime from mock providers', () => {
    const runtime: Runtime = {
      queue: createMockQueue(),
      cache: createMockCache(),
      storage: createMockStorage(),
      scheduler: createMockScheduler(),
      db: {} as any,
      config: {
        encryptionKey: '12345678901234567890123456789012',
        publicUrl: 'http://localhost:3000',
        betterAuthSecret: '',
        betterAuthUrl: '',
      },
    }
    expect(runtime.queue).toBeDefined()
    expect(runtime.cache).toBeDefined()
    expect(runtime.storage).toBeDefined()
    expect(runtime.scheduler).toBeDefined()
    expect(runtime.config.encryptionKey).toBeDefined()
    expect(runtime.config.publicUrl).toBeDefined()
  })

  it('RuntimeConfig optional fields default to undefined', () => {
    const config: RuntimeConfig = {
      encryptionKey: 'test',
      publicUrl: 'http://test',
      betterAuthSecret: '',
      betterAuthUrl: '',
    }
    expect(config.signingSecrets).toBeUndefined()
    expect(config.serviceKey).toBeUndefined()
  })
})

describe('Queue helpers use Runtime.queue', () => {
  it('addWebhookJob routes to correct queue', async () => {
    const { addWebhookJob, QUEUE_NAMES } = await import('../../src/lib/queue/queues')
    const queue = createMockQueue()
    const runtime: Runtime = {
      queue, cache: createMockCache(), storage: createMockStorage(),
      scheduler: createMockScheduler(), db: {} as any,
      config: { encryptionKey: 'test', publicUrl: 'http://test', betterAuthSecret: '', betterAuthUrl: '' },
    }

    await addWebhookJob(runtime, {
      orgId: 'o1', triggerSourceId: 'ts1',
      payload: { body: {}, headers: {}, queryParams: {} },
      saveSampleData: false,
    })

    expect(queue.sent).toHaveLength(1)
    expect(queue.sent[0].queueName).toBe(QUEUE_NAMES.WEBHOOK)
    expect((queue.sent[0].data as any).type).toBe('WEBHOOK')
  })

  it('addPollingJob routes to correct queue', async () => {
    const { addPollingJob, QUEUE_NAMES } = await import('../../src/lib/queue/queues')
    const queue = createMockQueue()
    const runtime: Runtime = {
      queue, cache: createMockCache(), storage: createMockStorage(),
      scheduler: createMockScheduler(), db: {} as any,
      config: { encryptionKey: 'test', publicUrl: 'http://test', betterAuthSecret: '', betterAuthUrl: '' },
    }

    await addPollingJob(runtime, {
      orgId: 'o1', triggerSourceId: 'ts1',
      integrationName: 'test-integration', triggerName: 'test-trigger',
    })

    expect(queue.sent).toHaveLength(1)
    expect(queue.sent[0].queueName).toBe(QUEUE_NAMES.POLLING)
  })

  it('addRenewalJob routes to correct queue', async () => {
    const { addRenewalJob, QUEUE_NAMES } = await import('../../src/lib/queue/queues')
    const queue = createMockQueue()
    const runtime: Runtime = {
      queue, cache: createMockCache(), storage: createMockStorage(),
      scheduler: createMockScheduler(), db: {} as any,
      config: { encryptionKey: 'test', publicUrl: 'http://test', betterAuthSecret: '', betterAuthUrl: '' },
    }

    await addRenewalJob(runtime, {
      orgId: 'o1', triggerSourceId: 'ts1',
      integrationName: 'test-integration', triggerName: 'test-trigger',
    })

    expect(queue.sent).toHaveLength(1)
    expect(queue.sent[0].queueName).toBe(QUEUE_NAMES.RENEWAL)
  })

  it('no EXECUTION queue exists', async () => {
    const { QUEUE_NAMES } = await import('../../src/lib/queue/queues')
    expect(QUEUE_NAMES).not.toHaveProperty('EXECUTION')
  })
})

describe('Cloudflare Scheduler (no-op)', () => {
  it('should import and create no-op scheduler', async () => {
    const { createCfSchedulerProvider } = await import(
      '@weavz/core/providers'
    )
    const scheduler = createCfSchedulerProvider()
    await scheduler.upsertRepeatingJob({
      jobId: 'test', queueName: 'q', data: {}, cronExpression: '* * * * *',
    })
    await scheduler.removeRepeatingJob('test')
  })
})
