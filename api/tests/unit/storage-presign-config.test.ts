import { describe, expect, it } from 'vitest'
import { getPresignedUrl } from '@weavz/core/storage'

describe('storage presign configuration', () => {
  it('supports S3-compatible endpoints for Docker and local MinIO', async () => {
    const url = await getPresignedUrl('storage/org-1/workspace/ws-1/file.txt', 300, {
      endpoint: 'http://localhost:9002',
      accessKeyId: 'minioadmin',
      secretAccessKey: 'minioadmin',
      bucketName: 'weavz-files',
      forcePathStyle: true,
    })

    const parsed = new URL(url)
    expect(parsed.origin).toBe('http://localhost:9002')
    expect(parsed.pathname).toBe('/weavz-files/storage/org-1/workspace/ws-1/file.txt')
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('300')
  })

  it('builds Cloudflare R2 endpoints from the account ID', async () => {
    const url = await getPresignedUrl('storage/org-1/workspace/ws-1/file.txt', 600, {
      accountId: 'abc123',
      accessKeyId: 'r2-access-key',
      secretAccessKey: 'r2-secret-key',
      bucketName: 'weavz-files',
    })

    const parsed = new URL(url)
    expect(parsed.origin).toBe('https://abc123.r2.cloudflarestorage.com')
    expect(parsed.pathname).toBe('/weavz-files/storage/org-1/workspace/ws-1/file.txt')
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('600')
  })

  it('fails clearly without an endpoint or R2 account ID', async () => {
    await expect(getPresignedUrl('storage/org/file.txt', 300, {
      accessKeyId: 'access-key',
      secretAccessKey: 'secret-key',
      bucketName: 'weavz-files',
    })).rejects.toThrow('Storage endpoint or R2 account ID is required')
  })
})
