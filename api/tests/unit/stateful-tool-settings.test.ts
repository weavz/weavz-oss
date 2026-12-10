import { describe, expect, it } from 'vitest'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { createMockRuntime } from '../helpers'
import { executeIntegrationAction } from '../../src/lib/actions/execute'

const ORG_ID = '550e8400-e29b-41d4-a716-446655440099'
const WORKSPACE_ID = '550e8400-e29b-41d4-a716-446655440001'
const END_USER_ID = '550e8400-e29b-41d4-a716-446655440002'

describe('persistent Storage/KV scope enforcement', () => {
  function registerFileOutputIntegration() {
    registerEmbeddedIntegrations({
      'file-output-scope-test': {
        metadata: () => ({
          displayName: 'File Output Scope Test',
          description: '',
          logoUrl: '',
          actions: {
            create_file: {
              name: 'create_file',
              displayName: 'Create File',
              description: '',
              requireAuth: false,
              props: {},
            },
          },
          triggers: {},
        }),
        getAction: (name: string) => name === 'create_file'
          ? {
              requireAuth: false,
              props: {},
              run: async (context: any) => {
                return {
                  url: await context.files.write({
                    fileName: '../reports/out.txt',
                    data: new TextEncoder().encode('hello'),
                    contentType: 'text/plain',
                  }),
                }
              },
            }
          : null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()
  }

  it('fails closed for default end-user storage without an endUserId', async () => {
    const runtime = createMockRuntime()

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'storage',
      actionName: 'write_file',
      auth: null,
      orgId: ORG_ID,
      workspaceId: WORKSPACE_ID,
      input: { path: 'notes.txt', content: 'hello' },
    })).rejects.toThrow('endUserId is required when Persistence Scope is "Current end user"')
  })

  it('writes default storage scope under the explicit end-user namespace', async () => {
    const runtime = createMockRuntime()
    const writes: Array<{ key: string; contentType?: string }> = []
    runtime.storage.put = async (key, _content, contentType) => {
      writes.push({ key, contentType })
    }

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'storage',
      actionName: 'write_file',
      auth: null,
      orgId: ORG_ID,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      input: { path: '../notes.txt', content: 'hello', contentType: 'text/plain' },
    })

    expect(result.success).toBe(true)
    expect(writes).toEqual([{
      key: `storage/${ORG_ID}/user/${WORKSPACE_ID}/${END_USER_ID}/notes.txt`,
      contentType: 'text/plain',
    }])
  })

  it('requires workspace context for external storage settings', async () => {
    const runtime = createMockRuntime()

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'storage',
      actionName: 'write_file',
      auth: null,
      orgId: ORG_ID,
      workspaceIntegrationSettings: { persistence: { scope: 'external', externalId: 'customer-1' } },
      input: { path: 'notes.txt', content: 'hello' },
    })).rejects.toThrow('workspaceId is required when Persistence Scope is "Custom namespace"')
  })

  it('fails closed for default end-user KV without an endUserId', async () => {
    const runtime = createMockRuntime()

    await expect(executeIntegrationAction(runtime, {
      integrationName: 'kv-store',
      actionName: 'put',
      auth: null,
      orgId: ORG_ID,
      workspaceId: WORKSPACE_ID,
      input: { key: 'session', value: { ok: true } },
    })).rejects.toThrow('endUserId is required when Persistence Scope is "Current end user"')
  })

  it('writes default KV scope under the explicit end-user context', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({ insertValues })

    const result = await executeIntegrationAction(runtime, {
      integrationName: 'kv-store',
      actionName: 'put',
      auth: null,
      orgId: ORG_ID,
      workspaceId: WORKSPACE_ID,
      endUserId: END_USER_ID,
      input: { key: 'session', value: { ok: true } },
    })

    expect(result.success).toBe(true)
    expect(insertValues).toEqual([{
      orgId: ORG_ID,
      contextId: `user:${WORKSPACE_ID}:${END_USER_ID}`,
      key: 'session',
      value: { ok: true },
    }])
  })

  it('stores action file outputs under the explicit end-user temp namespace', async () => {
    registerFileOutputIntegration()
    const runtime = createMockRuntime()
    const writes: Array<{ key: string; contentType?: string }> = []
    runtime.storage.put = async (key, _content, contentType) => {
      writes.push({ key, contentType })
    }

    try {
      const result = await executeIntegrationAction(runtime, {
        integrationName: 'file-output-scope-test',
        actionName: 'create_file',
        auth: null,
        orgId: ORG_ID,
        workspaceId: WORKSPACE_ID,
        endUserId: END_USER_ID,
        input: {},
      })

      expect(result.success).toBe(true)
      expect((result.output as { url: string }).url).toContain(`workspaceId=${encodeURIComponent(WORKSPACE_ID)}`)
      expect((result.output as { url: string }).url).toContain('download=1')
      expect(writes).toHaveLength(1)
      expect(writes[0].key).toMatch(new RegExp(`^storage/${ORG_ID}/temp/${WORKSPACE_ID}/user/${END_USER_ID}/[0-9a-f-]+_reports/out\\.txt$`))
      expect(writes[0].contentType).toBe('text/plain')
    } finally {
      clearIntegrationCache()
    }
  })

  it('returns direct signed URLs for action file outputs when storage signing is configured', async () => {
    registerFileOutputIntegration()
    const runtime = createMockRuntime()
    runtime.config = {
      ...runtime.config,
      storageEndpoint: 'http://localhost:9002',
      storageAccessKeyId: 'minioadmin',
      storageSecretAccessKey: 'minioadmin',
      storageBucketName: 'weavz-files',
    }
    const keys: string[] = []
    runtime.storage.put = async (key) => {
      keys.push(key)
    }

    try {
      const result = await executeIntegrationAction(runtime, {
        integrationName: 'file-output-scope-test',
        actionName: 'create_file',
        auth: null,
        orgId: ORG_ID,
        workspaceId: WORKSPACE_ID,
        endUserId: END_USER_ID,
        input: {},
      })

      const url = new URL((result.output as { url: string }).url)
      expect(url.origin).toBe('http://localhost:9002')
      expect(decodeURIComponent(url.pathname)).toContain(`/weavz-files/${keys[0]}`)
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600')
    } finally {
      clearIntegrationCache()
    }
  })
})
