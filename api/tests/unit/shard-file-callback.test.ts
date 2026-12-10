import { describe, expect, it } from 'vitest'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { registerShardCallback, removeShardCallback } from '../../src/lib/shards/callback-registry'

const WORKSPACE_ID = '550e8400-e29b-41d4-a716-4466554400a1'
const END_USER_ID = '550e8400-e29b-41d4-a716-4466554400b2'

describe('shard file callback', () => {
  it('persists shard file writes to workspace-scoped temp storage', async () => {
    const runtime = createMockRuntime()
    const writes: Array<{ key: string; data: Uint8Array | string | ArrayBuffer; contentType?: string }> = []
    runtime.storage.put = async (key, data, contentType) => {
      writes.push({ key, data, contentType })
    }

    const token = registerShardCallback({
      runtime,
      auth: null,
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: null,
      integrationName: 'amazon-s3',
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/shard/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'file_write',
          fileName: '../exports/report.pdf',
          dataBase64: Buffer.from('pdf-data').toString('base64'),
          contentType: 'application/pdf',
        }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { url: string }
      expect(body.url).toContain('/api/v1/files?key=')
      expect(body.url).toContain('download=1')
      expect(body.url).toContain(`workspaceId=${encodeURIComponent(WORKSPACE_ID)}`)
      expect(writes).toHaveLength(1)
      expect(writes[0].key).toMatch(new RegExp(`^storage/${VALID_ORG}/temp/${WORKSPACE_ID}/[0-9a-f-]+_exports/report\\.pdf$`))
      expect(writes[0].key).not.toContain('..')
      expect(writes[0].contentType).toBe('application/pdf')
      expect(Buffer.from(writes[0].data as Uint8Array).toString('utf8')).toBe('pdf-data')
    } finally {
      removeShardCallback(token)
    }
  })

  it('persists shard file writes to end-user-scoped temp storage when available', async () => {
    const runtime = createMockRuntime()
    const keys: string[] = []
    runtime.storage.put = async (key) => {
      keys.push(key)
    }

    const token = registerShardCallback({
      runtime,
      auth: null,
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      integrationName: 'elevenlabs',
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      const res = await app.request('/api/internal/shard/callback', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'file_write',
          fileName: 'audio.mp3',
          dataBase64: Buffer.from('audio-data').toString('base64'),
        }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { url: string }
      expect(body.url).toContain(`workspaceId=${encodeURIComponent(WORKSPACE_ID)}`)
      expect(body.url).toContain('download=1')
      expect(keys).toHaveLength(1)
      expect(keys[0]).toMatch(new RegExp(`^storage/${VALID_ORG}/temp/${WORKSPACE_ID}/user/${END_USER_ID}/[0-9a-f-]+_audio\\.mp3$`))
    } finally {
      removeShardCallback(token)
    }
  })

  it('keeps a shard callback token usable for multiple file writes in one execution', async () => {
    const runtime = createMockRuntime()
    const keys: string[] = []
    runtime.storage.put = async (key) => {
      keys.push(key)
    }

    const token = registerShardCallback({
      runtime,
      auth: null,
      orgId: VALID_ORG,
      workspaceId: WORKSPACE_ID,
      endUserId: null,
      integrationName: 'docusign',
      createdAt: Date.now(),
    })

    try {
      const app = createTestApp(runtime)
      for (const fileName of ['a.pdf', 'b.pdf']) {
        const res = await app.request('/api/internal/shard/callback', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'file_write',
            fileName,
            dataBase64: Buffer.from(fileName).toString('base64'),
          }),
        })
        expect(res.status).toBe(200)
      }

      expect(keys).toHaveLength(2)
      expect(keys[0]).toContain('_a.pdf')
      expect(keys[1]).toContain('_b.pdf')
    } finally {
      removeShardCallback(token)
    }
  })
})
