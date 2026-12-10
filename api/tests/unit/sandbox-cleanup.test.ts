import { describe, expect, it, vi } from 'vitest'
import { cleanupWorkspaceStorage } from '@weavz/core/storage'
import { cleanupExpiredSandboxInstances } from '../../src/lib/sandbox/instances'
import { createMockRuntime, VALID_ORG } from '../helpers'

function createCleanupDb(expiredRows: any[] = [], purgedRows: any[] = []) {
  const updates: any[] = []
  const db = {
    select: () => ({
      from() { return this },
      where() { return this },
      limit() { return Promise.resolve(expiredRows) },
    }),
    update: () => ({
      set(values: any) {
        updates.push(values)
        return this
      },
      where() { return Promise.resolve([]) },
    }),
    delete: () => ({
      where() { return this },
      returning() { return Promise.resolve(purgedRows) },
    }),
  } as any
  return { db, updates }
}

describe('sandbox cleanup', () => {
  it('destroys expired sandbox instances through the sandbox worker and purges old ledger rows', async () => {
    const { db, updates } = createCleanupDb([
      {
        id: '550e8400-e29b-41d4-a716-446655440001',
        sandboxId: 'weavz-adv-expired',
      },
    ], [{ id: '550e8400-e29b-41d4-a716-446655440002' }])
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config = {
      ...runtime.config,
      sandboxWorkerUrl: 'https://sandbox.example.com',
      sandboxWorkerSecret: 'sandbox-secret',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ destroyed: true, lease: { stoppedAt: Date.now() } }),
    )

    try {
      const result = await cleanupExpiredSandboxInstances(runtime)

      expect(result).toEqual({ checked: 1, destroyed: 1, failed: 0, purgedLedgerRows: 1 })
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://sandbox.example.com/api/sandbox/weavz-adv-expired',
        expect.objectContaining({
          method: 'DELETE',
          headers: expect.objectContaining({ Authorization: 'Bearer sandbox-secret' }),
        }),
      )
      expect(updates[0]).toMatchObject({ status: 'destroyed', destroyError: null })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('destroys expired MCP code sandboxes through the MCP sandbox worker', async () => {
    const { db } = createCleanupDb([
      {
        id: '550e8400-e29b-41d4-a716-446655440003',
        sandboxId: 'weavz-code-server-run',
        runtime: 'mcp-code',
      },
    ])
    const runtime = createMockRuntime()
    runtime.db = db
    runtime.config = {
      ...runtime.config,
      sandboxWorkerSecret: 'sandbox-secret',
      mcpSandboxWorkerUrl: 'https://mcp-sandbox.example.com',
      mcpSandboxWorkerSecret: 'sandbox-secret',
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ destroyed: true, lease: { stoppedAt: Date.now() } }),
    )

    try {
      const result = await cleanupExpiredSandboxInstances(runtime)

      expect(result).toEqual({ checked: 1, destroyed: 1, failed: 0, purgedLedgerRows: 0 })
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://mcp-sandbox.example.com/api/sandbox/weavz-code-server-run',
        expect.objectContaining({
          method: 'DELETE',
          headers: expect.objectContaining({ Authorization: 'Bearer sandbox-secret' }),
        }),
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('does not attempt cleanup when the sandbox worker is not configured', async () => {
    const { db } = createCleanupDb([{ id: '1', sandboxId: 'weavz-adv-expired' }])
    const runtime = createMockRuntime()
    runtime.db = db

    const result = await cleanupExpiredSandboxInstances(runtime)

    expect(result).toEqual({ checked: 0, destroyed: 0, failed: 0, purgedLedgerRows: 0 })
  })

  it.each([200, 404, 503])('retains cleanup retries when status %s does not prove resource stop', async status => {
    const { db, updates } = createCleanupDb([{ id: 'fixture', sandboxId: 'unconfirmed-stop' }])
    const runtime = createMockRuntime(); runtime.db = db
    Object.assign(runtime.config, { sandboxWorkerUrl: 'https://sandbox.example.com', sandboxWorkerSecret: 'fixture' })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ destroyed: false }, { status }))
    try {
      expect(await cleanupExpiredSandboxInstances(runtime)).toMatchObject({ destroyed: 0, failed: 1 })
      expect(updates.some(value => value.status === 'destroyed')).toBe(false)
      expect(updates[0]).toHaveProperty('cleanupAttempts')
    } finally { fetchSpy.mockRestore() }
  })

  it('deletes only storage prefixes owned by the deleted workspace', async () => {
    const runtime = createMockRuntime()
    const workspaceId = '550e8400-e29b-41d4-a716-446655440501'
    const otherWorkspaceId = '550e8400-e29b-41d4-a716-446655440502'

    await runtime.storage.put(`storage/${VALID_ORG}/workspace/${workspaceId}/file.txt`, 'workspace')
    await runtime.storage.put(`storage/${VALID_ORG}/user/${workspaceId}/user-1/file.txt`, 'user')
    await runtime.storage.put(`storage/${VALID_ORG}/ext/${workspaceId}/agent/file.txt`, 'external')
    await runtime.storage.put(`storage/${VALID_ORG}/temp/${workspaceId}/tmp.txt`, 'temp')
    await runtime.storage.put(`storage/${VALID_ORG}/workspace/${otherWorkspaceId}/file.txt`, 'other')

    const deleted = await cleanupWorkspaceStorage(runtime, VALID_ORG, workspaceId)

    expect(deleted).toBe(4)
    await expect(runtime.storage.get(`storage/${VALID_ORG}/workspace/${workspaceId}/file.txt`)).resolves.toBeNull()
    await expect(runtime.storage.get(`storage/${VALID_ORG}/workspace/${otherWorkspaceId}/file.txt`)).resolves.not.toBeNull()
  })
})
