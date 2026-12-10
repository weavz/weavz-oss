import { Hono } from 'hono'
import { app } from '../src/app'
import type { Auth } from '@weavz/core/auth'
import type {
  Runtime,
  QueueProvider,
  CacheProvider,
  StorageProvider,
  SchedulerProvider,
  RuntimeConfig,
} from '@weavz/core/providers'

// ============================================================================
// Mock Providers — reusable across all tests
// ============================================================================

export function createMockCache(): CacheProvider {
  const store = new Map<string, { value: string; expiresAt: number }>()
  return {
    async get(key) {
      const entry = store.get(key)
      if (!entry) return null
      if (Date.now() > entry.expiresAt) { store.delete(key); return null }
      return entry.value
    },
    async set(key, value, ttlSeconds) {
      store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
    },
    async setNx(key, value, ttlSeconds) {
      const existing = store.get(key)
      if (existing && Date.now() <= existing.expiresAt) return false
      store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
      return true
    },
    async delete(key) {
      store.delete(key)
    },
    async incr(key) {
      const entry = store.get(key)
      const currentValue = entry && Date.now() <= entry.expiresAt ? parseInt(entry.value, 10) : 0
      const newValue = currentValue + 1
      // Set with 24hr TTL if not exists (mimics production behavior)
      store.set(key, { value: String(newValue), expiresAt: Date.now() + 86_400 * 1000 })
      return newValue
    },
  }
}

export function createMockStorage(): StorageProvider {
  const data = new Map<string, { content: ArrayBuffer; contentType?: string; lastModified: Date }>()
  return {
    async put(key, content, contentType) {
      const buf = typeof content === 'string'
        ? new TextEncoder().encode(content).buffer
        : content instanceof Uint8Array
          ? content.buffer
          : content
      data.set(key, { content: buf as ArrayBuffer, contentType, lastModified: new Date() })
    },
    async get(key) {
      const entry = data.get(key)
      return entry?.content ?? null
    },
    async delete(key) {
      data.delete(key)
    },
    async list(prefix) {
      return Array.from(data.keys()).filter(key => key.startsWith(prefix))
    },
    async listWithSizes(prefix) {
      return Array.from(data.entries())
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, size: value.content.byteLength, lastModified: value.lastModified }))
    },
  }
}

export function createMockQueue(): QueueProvider & {
  sent: Array<{ queueName: string; data: unknown; options?: { delaySeconds?: number } }>
} {
  const sent: Array<{ queueName: string; data: unknown; options?: { delaySeconds?: number } }> = []
  return {
    sent,
    async send(queueName, data, options) {
      sent.push({ queueName, data, options })
    },
  }
}

export function createMockScheduler(): SchedulerProvider & { jobs: Map<string, unknown> } {
  const jobs = new Map<string, unknown>()
  return {
    jobs,
    async upsertRepeatingJob(params) { jobs.set(params.jobId, params) },
    async removeRepeatingJob(jobId) { jobs.delete(jobId) },
  }
}

/**
 * Create a mock Database that stubs Drizzle ORM chainable methods.
 */
export function createMockDb(overrides: {
  selectResult?: unknown[]
  insertResult?: unknown[]
  deleteResult?: unknown[]
  updateResult?: unknown[]
  insertValues?: unknown[]
} = {}) {
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.leftJoin = () => obj
    obj.innerJoin = () => obj
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.groupBy = () => obj
    obj.onConflictDoNothing = () => Promise.resolve(result)
    obj.onConflictDoUpdate = () => Promise.resolve(result)
    obj.returning = () => Promise.resolve(result)
    obj.values = (values: unknown) => {
      overrides.insertValues?.push(values)
      return obj
    }
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  const db = {
    select: () => chain(overrides.selectResult ?? []),
    insert: () => chain(overrides.insertResult ?? []),
    delete: () => chain(overrides.deleteResult ?? []),
    update: () => chain(overrides.updateResult ?? []),
    execute: () => Promise.resolve([]),
    // Transaction support for production hardening fixes
    transaction: async (callback: (tx: any) => Promise<any>) => {
      // For testing, we don't need real transaction isolation
      // Just execute the callback with the same mock db
      return callback(db)
    },
  } as any

  return db
}

export function createMockRuntime(dbOverrides?: Parameters<typeof createMockDb>[0]): Runtime {
  return {
    queue: createMockQueue(),
    cache: createMockCache(),
    storage: createMockStorage(),
    scheduler: createMockScheduler(),
    db: createMockDb(dbOverrides),
    config: {
      encryptionKey: '12345678901234567890123456789012',
      publicUrl: 'http://localhost:3000',
      betterAuthSecret: '',
      betterAuthUrl: '',
      serviceKey: 'test-service-key-12345',
    },
  }
}

/**
 * Wraps the shared app with runtime middleware for testing.
 * Mimics what entry/cloudflare.ts and entry/node.ts do.
 */
export function createMockAuthSession(userId = VALID_USER): Auth {
  return {
    api: {
      getSession: async () => ({
        session: { id: 'test-session' },
        user: { id: userId },
      }),
    },
  } as unknown as Auth
}

export function createTestApp(runtime: Runtime, options: { auth?: Auth } = {}) {
  const testApp = new Hono()
  testApp.use('*', async (c, next) => {
    c.set('runtime', runtime)
    if (options.auth) c.set('auth', options.auth)
    await next()
  })
  testApp.route('/', app)
  return testApp
}

export const VALID_ORG = '550e8400-e29b-41d4-a716-446655440099'
export const VALID_USER = '660e8400-e29b-41d4-a716-446655440088'
