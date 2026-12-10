import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { getShardBinding } from '../../src/lib/shards/shard-router'
import { googleCloudStorage } from '../../../packages/core/src/integrations/google-cloud-storage'

const auth = { access_token: 'ya29.test-token' }
const originalFetch = globalThis.fetch

describe('Google Cloud Storage embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'google-cloud-storage': googleCloudStorage })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('registers the full action and trigger surface as embedded', async () => {
    const metadata = await getIntegrationMetadata('google-cloud-storage')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Google Cloud Storage')
    expect(metadata!.auth?.type).toBe('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual([
      'create_bucket',
      'delete_empty_bucket',
      'clone_object',
      'delete_object',
      'search_objects',
      'search_buckets',
      'create_object_acl',
      'delete_object_acl',
      'create_bucket_acl',
      'delete_bucket_acl',
      'create_bucket_default_object_acl',
      'delete_bucket_default_object_acl',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['new_object_created', 'object_updated'])

    const trigger = await getIntegrationTrigger('google-cloud-storage', 'new_object_created')
    expect(trigger!.type).toBe('WEBHOOK')
  })

  it('does not keep an npm shard fallback after embedding', () => {
    const shardSource = readFileSync(new URL('../../../workers/shard-4/src/index.ts', import.meta.url), 'utf8')
    expect(getShardBinding('google-cloud-storage')).toBeNull()
    expect(shardSource).not.toContain("@activepieces/piece-google-cloud-storage")
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/google-cloud-storage/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('creates buckets through the JSON storage API', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return Response.json({ name: 'weavz-gcs-test', location: 'US' })
    }) as typeof fetch

    const action = await getIntegrationAction('google-cloud-storage', 'create_bucket')
    const result = await action!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        name: 'weavz-gcs-test',
        location: 'US',
        storageClass: 'STANDARD',
        versioning: true,
        uniformBucketLevelAccess: false,
        labels: { app: 'weavz' },
      },
    })

    expect(result).toEqual({ name: 'weavz-gcs-test', location: 'US' })
    expect(requestUrl).toBe('https://www.googleapis.com/storage/v1/b?project=weavz-dev')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer ya29.test-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      name: 'weavz-gcs-test',
      location: 'US',
      storageClass: 'STANDARD',
      versioning: { enabled: true },
      iamConfiguration: { uniformBucketLevelAccess: { enabled: false } },
      labels: { app: 'weavz' },
    })
  })

  it('searches objects with query filters', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return Response.json({
        items: [{ name: 'folder/file.txt' }],
        prefixes: ['folder/'],
        nextPageToken: 'next',
      })
    }) as typeof fetch

    const action = await getIntegrationAction('google-cloud-storage', 'search_objects')
    const result = await action!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        bucket: 'bucket-a',
        prefix: 'folder/',
        matchGlob: '*.txt',
        delimiter: '/',
        includeFoldersAsPrefixes: true,
        versions: false,
        pageToken: 'page-1',
        maxResults: 100,
      },
    }) as { items: unknown[]; totalItems: number }

    const url = new URL(requestUrl)
    expect(`${url.origin}${url.pathname}`).toBe('https://www.googleapis.com/storage/v1/b/bucket-a/o')
    expect(url.searchParams.get('prefix')).toBe('folder/')
    expect(url.searchParams.get('matchGlob')).toBe('*.txt')
    expect(url.searchParams.get('delimiter')).toBe('/')
    expect(url.searchParams.get('includeFoldersAsPrefixes')).toBe('true')
    expect(url.searchParams.get('versions')).toBe('false')
    expect(result.totalItems).toBe(1)
  })

  it('clones and deletes objects with encoded object paths', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return Response.json({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('google-cloud-storage', 'clone_object'))!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        sourceBucket: 'source',
        sourceObject: 'folder/source file.txt',
        destBucket: 'dest',
        destObject: 'copy/file.txt',
        metadataOverrides: { contentType: 'text/plain' },
      },
    })
    await (await getIntegrationAction('google-cloud-storage', 'delete_object'))!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        bucket: 'dest',
        object: 'copy/file.txt',
        generation: 123,
      },
    })

    expect(calls[0]).toEqual({
      url: 'https://www.googleapis.com/storage/v1/b/source/o/folder%2Fsource%20file.txt/copyTo/b/dest/o/copy%2Ffile.txt',
      method: 'POST',
      body: { contentType: 'text/plain' },
    })
    expect(calls[1].method).toBe('DELETE')
    expect(calls[1].url).toBe('https://www.googleapis.com/storage/v1/b/dest/o/copy%2Ffile.txt?generation=123')
  })

  it('creates and deletes ACL entries', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return Response.json({ entity: 'user-test@example.com', role: 'READER' })
    }) as typeof fetch

    await (await getIntegrationAction('google-cloud-storage', 'create_object_acl'))!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        bucket: 'bucket-a',
        object: 'folder/file.txt',
        entity: 'user-test@example.com',
        role: 'READER',
        generation: 456,
      },
    })
    await (await getIntegrationAction('google-cloud-storage', 'delete_bucket_default_object_acl'))!.run({
      auth,
      propsValue: {
        projectId: 'weavz-dev',
        bucket: 'bucket-a',
        entity: 'allUsers',
      },
    })

    expect(calls[0]).toEqual({
      url: 'https://www.googleapis.com/storage/v1/b/bucket-a/o/folder%2Ffile.txt/acl?generation=456',
      method: 'POST',
      body: { entity: 'user-test@example.com', role: 'READER' },
    })
    expect(calls[1]).toEqual({
      url: 'https://www.googleapis.com/storage/v1/b/bucket-a/defaultObjectAcl/allUsers',
      method: 'DELETE',
      body: undefined,
    })
  })

  it('creates webhook trigger resources and decodes Pub/Sub payloads', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (String(input).includes('/serviceAccount')) {
        return Response.json({ email_address: 'service-123@gs-project-accounts.iam.gserviceaccount.com' })
      }
      if (String(input).includes(':getIamPolicy')) {
        return Response.json({ bindings: [{ role: 'roles/viewer', members: ['user:test@example.com'] }], etag: 'abc' })
      }
      if (String(input).includes(':setIamPolicy')) {
        return Response.json({})
      }
      if (String(input).includes('/notificationConfigs')) {
        return Response.json({ id: 'notif-1' })
      }
      return Response.json({})
    }) as typeof fetch

    vi.spyOn(Date, 'now').mockReturnValue(123456)
    const trigger = await getIntegrationTrigger('google-cloud-storage', 'new_object_created')
    const store = new Map<string, unknown>()

    await trigger!.onEnable({
      auth,
      propsValue: { projectId: 'weavz-dev', bucket: 'bucket-a', prefix: 'incoming/' },
      webhookUrl: 'https://platform.weavz.io/webhook/gcs',
      store: {
        put: async (key: string, value: unknown) => { store.set(key, value) },
      },
    })

    expect(calls.map(call => [call.method, call.url])).toEqual([
      ['PUT', 'https://pubsub.googleapis.com/v1/projects/weavz-dev/topics/ap-gcs-bucket-a-123456'],
      ['GET', 'https://www.googleapis.com/storage/v1/projects/weavz-dev/serviceAccount'],
      ['POST', 'https://pubsub.googleapis.com/v1/projects/weavz-dev/topics/ap-gcs-bucket-a-123456:getIamPolicy'],
      ['POST', 'https://pubsub.googleapis.com/v1/projects/weavz-dev/topics/ap-gcs-bucket-a-123456:setIamPolicy'],
      ['POST', 'https://www.googleapis.com/storage/v1/b/bucket-a/notificationConfigs'],
      ['PUT', 'https://pubsub.googleapis.com/v1/projects/weavz-dev/subscriptions/ap-gcs-bucket-a-123456'],
    ])
    expect(calls[3].body).toEqual({
      policy: {
        bindings: [
          { role: 'roles/viewer', members: ['user:test@example.com'] },
          { role: 'roles/pubsub.publisher', members: ['serviceAccount:service-123@gs-project-accounts.iam.gserviceaccount.com'] },
        ],
        etag: 'abc',
      },
    })
    expect(calls[4].body).toEqual({
      topic: 'projects/weavz-dev/topics/ap-gcs-bucket-a-123456',
      payload_format: 'JSON_API_V1',
      event_types: ['OBJECT_FINALIZE'],
      object_name_prefix: 'incoming/',
    })
    expect(store.get('_trigger')).toEqual({
      topicName: 'ap-gcs-bucket-a-123456',
      subscriptionName: 'ap-gcs-bucket-a-123456',
      notificationId: 'notif-1',
    })

    const payload = Buffer.from(JSON.stringify({ name: 'incoming/file.txt', bucket: 'bucket-a' })).toString('base64')
    const result = await trigger!.run({ payload: { body: { message: { data: payload } } } })
    expect(result).toEqual([{ name: 'incoming/file.txt', bucket: 'bucket-a' }])
  })

  it('subscribes object updates to finalize and metadata events', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (String(input).includes('/serviceAccount')) {
        return Response.json({ email_address: 'service-123@gs-project-accounts.iam.gserviceaccount.com' })
      }
      if (String(input).includes(':getIamPolicy')) return Response.json({ bindings: [] })
      if (String(input).includes('/notificationConfigs')) return Response.json({ id: 'notif-2' })
      return Response.json({})
    }) as typeof fetch

    vi.spyOn(Date, 'now').mockReturnValue(654321)
    const trigger = await getIntegrationTrigger('google-cloud-storage', 'object_updated')
    await trigger!.onEnable({
      auth,
      propsValue: { projectId: 'weavz-dev', bucket: 'bucket-a' },
      webhookUrl: 'https://platform.weavz.io/webhook/gcs',
      store: { put: async () => {} },
    })

    const notificationCall = calls.find(call => call.url.endsWith('/notificationConfigs'))
    expect(notificationCall?.body).toMatchObject({
      event_types: ['OBJECT_FINALIZE', 'OBJECT_METADATA_UPDATE'],
    })
  })

  it('cleans up trigger resources on disable', async () => {
    const calls: Array<{ url: string; method?: string }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method })
      return Response.json({})
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('google-cloud-storage', 'new_object_created')
    await trigger!.onDisable({
      auth,
      propsValue: { projectId: 'weavz-dev', bucket: 'bucket-a' },
      store: {
        get: async () => ({
          topicName: 'ap-gcs-bucket-a-123456',
          subscriptionName: 'ap-gcs-bucket-a-123456',
          notificationId: 'notif-1',
        }),
      },
    })

    expect(calls).toEqual([
      { method: 'DELETE', url: 'https://pubsub.googleapis.com/v1/projects/weavz-dev/subscriptions/ap-gcs-bucket-a-123456' },
      { method: 'DELETE', url: 'https://www.googleapis.com/storage/v1/b/bucket-a/notificationConfigs/notif-1' },
      { method: 'DELETE', url: 'https://pubsub.googleapis.com/v1/projects/weavz-dev/topics/ap-gcs-bucket-a-123456' },
    ])
  })

  it('cleans up partial trigger setup when notification creation fails', async () => {
    const calls: Array<{ url: string; method?: string }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method })
      if (String(input).includes('/serviceAccount')) {
        return Response.json({ email_address: 'service-123@gs-project-accounts.iam.gserviceaccount.com' })
      }
      if (String(input).includes(':getIamPolicy')) return Response.json({ bindings: [] })
      if (String(input).includes('/notificationConfigs') && init?.method === 'POST') {
        return Response.json({ error: { message: 'backend down' } }, { status: 500 })
      }
      return Response.json({})
    }) as typeof fetch

    vi.spyOn(Date, 'now').mockReturnValue(123456)
    const trigger = await getIntegrationTrigger('google-cloud-storage', 'new_object_created')
    await expect(trigger!.onEnable({
      auth,
      propsValue: { projectId: 'weavz-dev', bucket: 'bucket-a' },
      webhookUrl: 'https://platform.weavz.io/webhook/gcs',
      store: { put: async () => {} },
    })).rejects.toThrow('Failed to setup Pub/Sub notifications')

    expect(calls).toContainEqual({
      method: 'DELETE',
      url: 'https://pubsub.googleapis.com/v1/projects/weavz-dev/subscriptions/ap-gcs-bucket-a-123456',
    })
    expect(calls).toContainEqual({
      method: 'DELETE',
      url: 'https://pubsub.googleapis.com/v1/projects/weavz-dev/topics/ap-gcs-bucket-a-123456',
    })
  })
})
