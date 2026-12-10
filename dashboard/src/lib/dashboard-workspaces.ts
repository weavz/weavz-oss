import type { Workspace } from './api'

export async function listAllWorkspacePages(loadPage: (offset: number) => Promise<{ workspaces: Workspace[]; total: number }>) {
  const workspaces = new Map<string, Workspace>()
  let offset = 0
  let total = 0
  do {
    const page = await loadPage(offset)
    total = page.total ?? page.workspaces.length
    const priorSize = workspaces.size
    for (const workspace of page.workspaces) workspaces.set(workspace.id, workspace)
    offset += page.workspaces.length
    if (offset < total && workspaces.size === priorSize) throw new Error('Workspace list was incomplete. Try refreshing it.')
  } while (offset < total)
  return { workspaces: [...workspaces.values()], total }
}

export function selectAvailableWorkspace(workspaces: Workspace[], preferredId: string, fallbackId: string) {
  return workspaces.some(workspace => workspace.id === preferredId) ? preferredId : fallbackId
}
