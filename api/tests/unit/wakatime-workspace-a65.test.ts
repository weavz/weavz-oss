import { expect, it, vi } from 'vitest'
import { getTableName } from 'drizzle-orm'
import { deleteWorkspaceWithConnections } from '../../src/lib/connections/delete-workspace'
function fakeDb(options: { exists: boolean; deleteSucceeds?: boolean; rejectCleanup?: boolean }) {
  const calls: string[] = [], snapshot = [{ integrationName: 'wakatime', orgId: 'org', oauthAppId: 'app', value: { encrypted: true } }]
  const tx = {
    select: () => ({ from: (table: any) => { const name = getTableName(table); calls.push(`select:${name}`); return { where: () => name === 'workspaces' ? { limit: () => ({ for: async (mode: string) => { calls.push(`lock:${mode}`); return options.exists ? [{ id: 'workspace' }] : [] } }) } : { for: async (mode: string) => { calls.push(`lock:connections:${mode}`); return snapshot } } } } }),
    delete: (table: any) => { const name = getTableName(table); calls.push(`delete:${name}`); return { where: () => name === 'workspaces' ? { returning: async () => options.deleteSucceeds === false ? [] : [{ id: 'workspace' }] } : options.rejectCleanup ? Promise.reject(new Error('cleanup failed')) : Promise.resolve() } },
  }
  const db = { transaction: vi.fn(async (fn: any) => { const result = await fn(tx); calls.push('commit'); return result }) }
  return { db: db as any, calls, snapshot }
}
it('locks the workspace, snapshots connections, then deletes the workspace before cleanup', async () => { const { db, calls, snapshot } = fakeDb({ exists: true }); expect(await deleteWorkspaceWithConnections(db, 'org', 'workspace')).toEqual({ deleted: true, connections: snapshot }); expect(calls).toEqual(['select:workspaces', 'lock:update', 'select:connections', 'lock:connections:update', 'delete:workspaces', 'delete:kv_entries', 'commit']); expect(calls).not.toContain('delete:connections') })
it('does not touch connections or cleanup when the workspace does not exist', async () => { const { db, calls } = fakeDb({ exists: false }); expect(await deleteWorkspaceWithConnections(db, 'org', 'missing')).toEqual({ deleted: false, connections: [] }); expect(calls).toEqual(['select:workspaces', 'lock:update', 'commit']) })
it('does not return token rows or run cleanup if deletion did not succeed', async () => { const { db, calls } = fakeDb({ exists: true, deleteSucceeds: false }); expect(await deleteWorkspaceWithConnections(db, 'org', 'workspace')).toEqual({ deleted: false, connections: [] }); expect(calls).not.toContain('delete:kv_entries') })
it('propagates transaction errors before any revocation can be attempted', async () => { const { db, calls } = fakeDb({ exists: true, rejectCleanup: true }); await expect(deleteWorkspaceWithConnections(db, 'org', 'workspace')).rejects.toThrow('cleanup failed'); expect(calls).not.toContain('commit') })
