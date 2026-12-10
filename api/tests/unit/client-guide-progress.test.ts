import { afterEach, describe, expect, it, vi } from 'vitest'
import { clientSetupScopeKey, readClientGuideProgress, writeClientGuideProgress } from '../../../dashboard/src/lib/client-guide-progress'

afterEach(() => vi.unstubAllGlobals())
describe('client setup progress', () => {
  it('separates setup interactions even when a connector URL is reused', () => {
    const endpoint = 'https://example.test/mcp/weavz'
    const identity = { userId: 'user-a', orgId: 'org-a' }
    const original = clientSetupScopeKey(endpoint, identity, 'workspace-a')
    expect(clientSetupScopeKey(endpoint, { ...identity }, 'workspace-a')).toBe(original)
    expect(clientSetupScopeKey(endpoint, identity, 'workspace-b')).not.toBe(original)
    expect(clientSetupScopeKey(endpoint, { ...identity, orgId: 'org-b' }, 'workspace-a')).not.toBe(original)
    expect(clientSetupScopeKey(endpoint, { ...identity, userId: 'user-b' }, 'workspace-a')).not.toBe(original)
    expect(clientSetupScopeKey(endpoint, null, 'workspace-a')).not.toBe(original)
  })
  it('isolates copied instructions by user, project, and workspace', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) })
    const identity = { userId: 'user-a', orgId: 'org-a' }
    writeClientGuideProgress(identity, 'workspace-a', { clientId: 'codex', clientName: 'Codex' })
    expect(readClientGuideProgress(identity, 'workspace-a')).toEqual({ clientId: 'codex', clientName: 'Codex' })
    expect(readClientGuideProgress({ ...identity, userId: 'user-b' }, 'workspace-a')).toBeNull()
    expect(readClientGuideProgress(identity, 'workspace-b')).toBeNull()
    expect(readClientGuideProgress(null, 'workspace-a')).toBeNull()
  })
  it('ignores corrupt local data', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{broken' })
    expect(readClientGuideProgress({ userId: 'a', orgId: 'b' }, 'c')).toBeNull()
  })
})
