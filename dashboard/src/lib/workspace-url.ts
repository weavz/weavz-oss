const WORKSPACE_PARAM = 'workspaceId'
const WORKSPACE_STORAGE_KEY = 'weavz:active-workspace-id'

export const WORKSPACE_SCOPE_CHANGED_EVENT = 'weavz:workspace-scope-changed'
export const WORKSPACES_CHANGED_EVENT = 'weavz:workspaces-changed'

function normalizeWorkspaceId(workspaceId?: string | null) {
  return workspaceId && workspaceId !== 'all' ? workspaceId : ''
}

export function getStoredWorkspaceId() {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(WORKSPACE_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function setActiveWorkspaceId(workspaceId?: string | null) {
  if (typeof window === 'undefined') return
  const nextWorkspaceId = normalizeWorkspaceId(workspaceId)
  const previousWorkspaceId = getStoredWorkspaceId()

  try {
    if (nextWorkspaceId) window.localStorage.setItem(WORKSPACE_STORAGE_KEY, nextWorkspaceId)
    else window.localStorage.removeItem(WORKSPACE_STORAGE_KEY)
  } catch {
    // Ignore storage failures; the URL remains the source of truth for the current page.
  }

  if (previousWorkspaceId !== nextWorkspaceId) {
    window.dispatchEvent(new CustomEvent(WORKSPACE_SCOPE_CHANGED_EVENT, {
      detail: { workspaceId: nextWorkspaceId },
    }))
  }
}

export function getWorkspaceIdFromUrl() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get(WORKSPACE_PARAM) || getStoredWorkspaceId()
}

export function workspaceSearch(workspaceId?: string | null) {
  return normalizeWorkspaceId(workspaceId) ? { [WORKSPACE_PARAM]: normalizeWorkspaceId(workspaceId) } : undefined
}

export function setWorkspaceIdInUrl(workspaceId?: string | null) {
  if (typeof window === 'undefined') return

  const url = new URL(window.location.href)
  const nextWorkspaceId = normalizeWorkspaceId(workspaceId)
  const previousUrlWorkspaceId = url.searchParams.get(WORKSPACE_PARAM) || ''

  if (nextWorkspaceId) {
    url.searchParams.set(WORKSPACE_PARAM, nextWorkspaceId)
  } else {
    url.searchParams.delete(WORKSPACE_PARAM)
  }

  if (previousUrlWorkspaceId !== nextWorkspaceId) {
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }
  setActiveWorkspaceId(nextWorkspaceId)
}

export function subscribeWorkspaceScopeChange(handler: (workspaceId: string) => void) {
  if (typeof window === 'undefined') return () => {}

  const handleScopeChange = (event: Event) => {
    const detail = (event as CustomEvent<{ workspaceId?: string }>).detail
    handler(detail?.workspaceId ?? getWorkspaceIdFromUrl())
  }
  const handlePopState = () => handler(getWorkspaceIdFromUrl())

  window.addEventListener(WORKSPACE_SCOPE_CHANGED_EVENT, handleScopeChange)
  window.addEventListener('popstate', handlePopState)
  return () => {
    window.removeEventListener(WORKSPACE_SCOPE_CHANGED_EVENT, handleScopeChange)
    window.removeEventListener('popstate', handlePopState)
  }
}

export function notifyWorkspacesChanged() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(WORKSPACES_CHANGED_EVENT))
}
