export const OVERVIEW_SETUP_HIDDEN_KEY = 'weavz:overview-setup:hidden:v1'
export const OVERVIEW_SETUP_HIDDEN_EVENT = 'weavz:overview-setup-hidden-changed'
export const ONBOARDING_GUIDE_KEY = 'weavz:onboarding-guide:v2'
export const ONBOARDING_GUIDE_DONE_EVENT = 'weavz:onboarding-guide-done'

export function readOverviewSetupHidden(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(OVERVIEW_SETUP_HIDDEN_KEY) === 'true'
  } catch {
    return false
  }
}

export function setOverviewSetupHidden(hidden: boolean) {
  if (typeof window === 'undefined') return
  try {
    if (hidden) window.localStorage.setItem(OVERVIEW_SETUP_HIDDEN_KEY, 'true')
    else window.localStorage.removeItem(OVERVIEW_SETUP_HIDDEN_KEY)
  } catch {
    // Ignore private browsing storage failures; the in-memory state still updates.
  }
  window.dispatchEvent(new CustomEvent(OVERVIEW_SETUP_HIDDEN_EVENT, { detail: { hidden } }))
}

export function getOnboardingGuideStorageKey(userId?: string | null, activeOrgId?: string | null): string {
  if (userId && activeOrgId) return `${ONBOARDING_GUIDE_KEY}:${userId}:${activeOrgId}`
  if (userId) return `${ONBOARDING_GUIDE_KEY}:${userId}`
  return ONBOARDING_GUIDE_KEY
}

export function readOnboardingGuideDone(userId?: string | null, activeOrgId?: string | null): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(getOnboardingGuideStorageKey(userId, activeOrgId)) === 'done'
  } catch {
    return false
  }
}

export function markOnboardingGuideDone(userId?: string | null, activeOrgId?: string | null) {
  if (typeof window === 'undefined') return
  const key = getOnboardingGuideStorageKey(userId, activeOrgId)
  try {
    window.localStorage.setItem(key, 'done')
  } catch {
    // Ignore private browsing storage failures; the shell can still update in-memory state.
  }
  window.dispatchEvent(new CustomEvent(ONBOARDING_GUIDE_DONE_EVENT, {
    detail: { key, userId, activeOrgId },
  }))
}
