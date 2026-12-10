import { Buffer } from 'node:buffer'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { amazonS3 } from '../../../packages/core/src/integrations/amazon-s3'

const auth = {
  type: 'CUSTOM_AUTH',
  props: {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'SECRET',
    bucket: 'weavz-test',
    region: 'us-east-1',
  },
}

const originalFetch = globalThis.fetch

describe('Amazon S3 embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'amazon-s3': amazonS3 })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('registers embedded metadata for the canonical action and trigger surface', async () => {
    const metadata = await getIntegrationMetadata('amazon-s3')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Amazon S3')
    expect(Object.keys(metadata!.actions)).toEqual([
      'upload-file',
      'read-file',
      'generate-signed-url',
      'generate-signed-upload-url',
      'moveFile',
      'deleteFile',
      'list-files',
      'decrypt-pgp-file',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['new_file'])

    const trigger = await getIntegrationTrigger('amazon-s3', 'new_file')
    expect(trigger).not.toBeNull()
    expect(trigger!.type).toBe('POLLING')

    const decryptAction = await getIntegrationAction('amazon-s3', 'decrypt-pgp-file')
    expect(decryptAction).not.toBeNull()
    expect(decryptAction!.props).toHaveProperty('secretArn')
    expect(decryptAction!.props).toHaveProperty('passphraseArn')
  })

  it('uploads file inputs using WebCrypto SigV4 headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return new Response('', { status: 200, headers: { etag: '"etag-123"' } })
    }) as typeof fetch

    const action = await getIntegrationAction('amazon-s3', 'upload-file')
    const result = await action!.run({
      auth,
      propsValue: {
        file: {
          filename: 'notes.txt',
          extension: 'txt',
          data: Buffer.from('hello s3'),
          mimeType: 'text/plain',
        },
        fileName: 'uploads/notes',
      },
    })

    expect(result).toEqual({ fileName: 'uploads/notes.txt', etag: '"etag-123"' })
    expect(requestUrl).toBe('https://weavz-test.s3.us-east-1.amazonaws.com/uploads/notes.txt')
    expect(requestInit?.method).toBe('PUT')
    expect(Buffer.from(requestInit?.body as Uint8Array).toString('utf8')).toBe('hello s3')

    const headers = requestInit?.headers as Record<string, string>
    expect(headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\//)
    expect(headers['content-type']).toBe('text/plain')
    expect(headers['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/)
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/)
  })

  it('generates path-style presigned upload URLs for S3-compatible endpoints', async () => {
    const action = await getIntegrationAction('amazon-s3', 'generate-signed-upload-url')
    const result = await action!.run({
      auth: {
        props: {
          ...auth.props,
          endpoint: 'http://localhost:9002',
        },
      },
      propsValue: { key: 'incoming/file.txt', expiresIn: 15 },
    }) as { url: string }

    const url = new URL(result.url)
    expect(`${url.origin}${url.pathname}`).toBe('http://localhost:9002/weavz-test/incoming/file.txt')
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host')
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('lists files in newest-first order with clamped max keys', async () => {
    let requestUrl = ''
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult>
          <IsTruncated>false</IsTruncated>
          <Contents>
            <Key>prefix/older.txt</Key>
            <LastModified>2026-01-01T00:00:00.000Z</LastModified>
            <ETag>"old"</ETag>
            <Size>10</Size>
            <StorageClass>STANDARD</StorageClass>
          </Contents>
          <Contents>
            <Key>prefix/newer.txt</Key>
            <LastModified>2026-02-01T00:00:00.000Z</LastModified>
            <ETag>"new"</ETag>
            <Size>20</Size>
            <StorageClass>STANDARD</StorageClass>
          </Contents>
        </ListBucketResult>`, { status: 200 })
    }) as typeof fetch

    const action = await getIntegrationAction('amazon-s3', 'list-files')
    const result = await action!.run({
      auth,
      propsValue: { prefix: 'prefix/', maxKeys: 5000 },
    }) as { files: Array<{ key: string }>; isTruncated: boolean }

    expect(new URL(requestUrl).searchParams.get('max-keys')).toBe('1000')
    expect(new URL(requestUrl).searchParams.get('prefix')).toBe('prefix/')
    expect(result.isTruncated).toBe(false)
    expect(result.files.map(file => file.key)).toEqual(['prefix/newer.txt', 'prefix/older.txt'])
  })

  it('returns S3-shaped trigger payloads with decoded XML entities', async () => {
    globalThis.fetch = vi.fn(async () => new Response(`<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult>
        <IsTruncated>false</IsTruncated>
        <Contents>
          <Key>prefix/a&amp;b.txt</Key>
          <LastModified>2026-02-01T00:00:00.000Z</LastModified>
          <ETag>&quot;etag&amp;value&quot;</ETag>
          <Size>20</Size>
          <StorageClass>STANDARD</StorageClass>
        </Contents>
      </ListBucketResult>`, { status: 200 })) as typeof fetch

    const trigger = await getIntegrationTrigger('amazon-s3', 'new_file')
    const store = new Map<string, unknown>()
    const result = await trigger!.run({
      auth,
      propsValue: { folderPath: 'prefix/' },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => { store.set(key, value) },
      },
    })

    expect(result).toEqual([{
      Key: 'prefix/a&b.txt',
      LastModified: '2026-02-01T00:00:00.000Z',
      ETag: '"etag&value"',
      Size: 20,
      StorageClass: 'STANDARD',
    }])
  })
})
