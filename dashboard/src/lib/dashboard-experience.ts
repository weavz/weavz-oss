import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'

export type DashboardExperience = 'my-ai' | 'platform'
export type OnboardingEntry = 'choose-organization' | 'choose-purpose' | 'resume' | 'create-space'
export function onboardingEntry({ activeOrganization, organizationCount, savedPreference }: { activeOrganization: boolean; organizationCount: number; savedPreference: boolean }): OnboardingEntry {
  if (!activeOrganization && organizationCount > 0) return 'choose-organization'
  if (activeOrganization && savedPreference) return 'resume'
  if (activeOrganization) return 'choose-purpose'
  return 'create-space'
}
const unavailableStorage = new Map<string, DashboardExperience>()
const EVENT = 'weavz:experience-changed'
export function dashboardExperienceKey(userId?: string, orgId?: string): string | null {
  return userId && orgId ? `weavz:experience:v1:${userId}:${orgId}` : null
}
export function readDashboardExperience(key: string | null): DashboardExperience {
  if (!key || typeof window === 'undefined') return 'my-ai'
  try { return window.localStorage.getItem(key) === 'platform' ? 'platform' : 'my-ai' } catch { return unavailableStorage.get(key) || 'my-ai' }
}
export function storedDashboardExperience(key: string | null): DashboardExperience | null {
  if (!key || typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(key)
    return value === 'my-ai' || value === 'platform' ? value : null
  } catch {
    const value = unavailableStorage.get(key)
    return value === 'my-ai' || value === 'platform' ? value : null
  }
}
export function writeDashboardExperience(key: string | null, value: DashboardExperience) {
  if (!key || typeof window === 'undefined') return
  try { window.localStorage.setItem(key, value) } catch { unavailableStorage.set(key, value) }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { key, value } }))
}
export function dashboardExperienceIntent(href?: string): DashboardExperience | null {
  if (typeof window === 'undefined' && !href) return null
  try {
    const url = new URL(href || window.location.href)
    const direct = url.searchParams.get('experience')
    if (direct === 'my-ai' || direct === 'platform') return direct
    const callback = url.searchParams.get('callbackURL')
    if (!callback) return null
    const target = new URL(callback, url.origin)
    if (target.origin !== url.origin) return null
    const value = target.searchParams.get('experience')
    return value === 'my-ai' || value === 'platform' ? value : null
  } catch { return null }
}

export function withDashboardExperienceIntent(path: string, intent = dashboardExperienceIntent()): string {
  if (!intent || typeof window === 'undefined') return path
  try {
    const target = new URL(path, window.location.origin)
    // Authorization callbacks keep their exact protocol parameters.
    if (target.origin !== window.location.origin || /^\/(?:api|oauth|mcp)(?:\/|$)/.test(target.pathname)) return path
    target.searchParams.set('experience', intent)
    return /^https?:\/\//i.test(path) ? target.toString() : `${target.pathname}${target.search}${target.hash}`
  } catch { return path }
}

export function applyDashboardExperienceIntent(userId?: string, orgId?: string): DashboardExperience | null {
  const key = dashboardExperienceKey(userId, orgId)
  if (!key || typeof window === 'undefined') return null
  const intent = dashboardExperienceIntent()
  if (!intent) return null
  let stored: string | null | undefined
  try { stored = window.localStorage.getItem(key) } catch { stored = unavailableStorage.get(key) }
  if (stored !== 'my-ai' && stored !== 'platform') writeDashboardExperience(key, intent)
  const url = new URL(window.location.href)
  url.searchParams.delete('experience')
  const callback = url.searchParams.get('callbackURL')
  if (callback) {
    try {
      const target = new URL(callback, url.origin)
      if (target.origin === url.origin && target.searchParams.has('experience')) {
        target.searchParams.delete('experience')
        url.searchParams.set('callbackURL', target.toString())
      }
    } catch { /* preserve an unrelated callback unchanged */ }
  }
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  return readDashboardExperience(key)
}

export function useDashboardExperiencePreference(userId?: string, orgId?: string) {
  const key = dashboardExperienceKey(userId, orgId)
  const subscribe = useCallback((notify: () => void) => {
    window.addEventListener(EVENT, notify)
    window.addEventListener('storage', notify)
    return () => { window.removeEventListener(EVENT, notify); window.removeEventListener('storage', notify) }
  }, [])
  const mode = useSyncExternalStore(subscribe, () => readDashboardExperience(key), () => 'my-ai' as DashboardExperience)
  const setMode = useCallback((value: DashboardExperience) => writeDashboardExperience(key, value), [key])
  return { mode, setMode }
}
export const DashboardExperienceContext = createContext<{ mode: DashboardExperience; setMode: (mode: DashboardExperience) => void }>({ mode: 'my-ai', setMode: () => {} })
export function useDashboardExperience() { return useContext(DashboardExperienceContext) }
