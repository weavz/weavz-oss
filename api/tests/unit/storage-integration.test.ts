import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { createMockRuntime, VALID_ORG } from '../helpers'

describe('Storage Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('storage')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('storage')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('Filesystem')
    expect(meta!.name).toBe('storage')
  })

  it('should have all 5 actions', async () => {
    const meta = await getIntegrationMetadata('storage')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('read_file')
    expect(actionNames).toContain('write_file')
    expect(actionNames).toContain('delete_file')
    expect(actionNames).toContain('list_files')
    expect(actionNames).toContain('get_download_url')
    expect(actionNames).toHaveLength(5)
  })

  it('should have path prop on read_file', async () => {
    const action = await getIntegrationAction('storage', 'read_file')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('path')
    expect(action!.props).toHaveProperty('outputEncoding')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have content and path props on write_file', async () => {
    const action = await getIntegrationAction('storage', 'write_file')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('path')
    expect(action!.props).toHaveProperty('content')
    expect(action!.props).toHaveProperty('contentType')
    expect(action!.props).toHaveProperty('contentEncoding')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('writes base64 content as binary bytes', async () => {
    const writes: Array<{ path: string; content: unknown; contentType?: string }> = []
    const action = await getIntegrationAction('storage', 'write_file')
    const result = await action!.run({
      propsValue: {
        path: 'attachments/report.pdf',
        content: '3q2+7w==',
        contentType: 'application/pdf',
        contentEncoding: 'base64',
      },
      __storage: {
        write: async (path: string, content: unknown, contentType?: string) => {
          writes.push({ path, content, contentType })
        },
      },
    })

    expect(result).toEqual({ success: true, path: 'attachments/report.pdf', contentEncoding: 'base64' })
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ path: 'attachments/report.pdf', contentType: 'application/pdf' })
    expect(writes[0].content).toBeInstanceOf(Uint8Array)
    expect(Array.from(writes[0].content as Uint8Array)).toEqual([0xde, 0xad, 0xbe, 0xef])
  })

  it('passes read outputEncoding through to the storage helper', async () => {
    const reads: Array<{ path: string; outputEncoding?: string }> = []
    const action = await getIntegrationAction('storage', 'read_file')
    const result = await action!.run({
      propsValue: {
        path: 'attachments/report.pdf',
        outputEncoding: 'base64',
      },
      __storage: {
        read: async (path: string, outputEncoding?: string) => {
          reads.push({ path, outputEncoding })
          return '3q2+7w=='
        },
      },
    })

    expect(result).toEqual({ content: '3q2+7w==', contentEncoding: 'base64', exists: true })
    expect(reads).toEqual([{ path: 'attachments/report.pdf', outputEncoding: 'base64' }])
  })

  it('should have path prop on delete_file', async () => {
    const action = await getIntegrationAction('storage', 'delete_file')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('path')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('should have prefix prop on list_files', async () => {
    const action = await getIntegrationAction('storage', 'list_files')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('prefix')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('creates short-lived download URLs through the storage helper', async () => {
    const calls: Array<{ path: string; expiresIn?: number }> = []
    const action = await getIntegrationAction('storage', 'get_download_url')
    const result = await action!.run({
      propsValue: {
        path: 'attachments/report.pdf',
        expiresInSeconds: 120,
      },
      __storage: {
        getDownloadUrl: async (path: string, expiresIn?: number) => {
          calls.push({ path, expiresIn })
          return 'https://signed.example/report.pdf'
        },
      },
    })

    expect(result).toEqual({
      url: 'https://signed.example/report.pdf',
      path: 'attachments/report.pdf',
      expiresInSeconds: 120,
    })
    expect(calls).toEqual([{ path: 'attachments/report.pdf', expiresIn: 120 }])
  })

  it('uses workspace integration persistence settings instead of caller-supplied scope input', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const runtime = createMockRuntime()

    await executeIntegrationAction(runtime, {
      integrationName: 'storage',
      actionName: 'write_file',
      input: {
        path: 'notes/a.txt',
        content: 'hello',
        scope: 'external',
        externalId: 'leaky',
      },
      auth: null,
      orgId: VALID_ORG,
      workspaceId,
      workspaceIntegrationSettings: { persistence: { scope: 'workspace' } },
    })

    const workspaceKey = `storage/${VALID_ORG}/workspace/${workspaceId}/notes/a.txt`
    const externalKey = `storage/${VALID_ORG}/ext/${workspaceId}/leaky/notes/a.txt`
    const workspaceContent = await runtime.storage.get(workspaceKey)
    const externalContent = await runtime.storage.get(externalKey)

    expect(workspaceContent).not.toBeNull()
    expect(new TextDecoder().decode(workspaceContent!)).toBe('hello')
    expect(externalContent).toBeNull()
  })
})
