import { describe, expect, it, vi } from 'vitest'
import { listAllWorkspacePages, selectAvailableWorkspace } from '../../../dashboard/src/lib/dashboard-workspaces'
import type { Workspace } from '../../../dashboard/src/lib/api'
const rows = Array.from({ length: 151 }, (_, index) => ({ id: `workspace-${index + 1}`, name: `Workspace ${index + 1}` })) as Workspace[]
describe('complete dashboard workspace selectors', () => {
  it('loads beyond the default 50 and preserves a deep link to workspace 51', async () => {
    const load = vi.fn(async (offset: number) => ({ workspaces: rows.slice(offset, offset + (offset ? 100 : 50)), total: rows.length }))
    const result = await listAllWorkspacePages(load)
    expect(load.mock.calls.map(([offset]) => offset)).toEqual([0, 50, 150])
    expect(result.workspaces).toHaveLength(151)
    expect(selectAvailableWorkspace(result.workspaces, 'workspace-51', 'all')).toBe('workspace-51')
    expect(selectAvailableWorkspace(result.workspaces, 'removed', 'all')).toBe('all')
  })
  it('returns an empty organization without fetching another page', async () => {
    const load = vi.fn(async () => ({ workspaces: [], total: 0 }))
    expect(await listAllWorkspacePages(load)).toEqual({ workspaces: [], total: 0 })
    expect(load).toHaveBeenCalledOnce()
  })
  it('reports an incomplete page instead of silently hiding existing workspaces', async () => {
    const load = vi.fn(async (offset: number) => ({ workspaces: offset ? [] : rows.slice(0, 50), total: rows.length }))
    await expect(listAllWorkspacePages(load)).rejects.toThrow('Workspace list was incomplete')
  })
})
