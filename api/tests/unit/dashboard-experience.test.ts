import { afterEach, describe, expect, it, vi } from 'vitest'
import { dashboardExperienceKey, readDashboardExperience, writeDashboardExperience } from '../../../dashboard/src/lib/dashboard-experience'
afterEach(() => vi.unstubAllGlobals())
describe('dashboard experience preference', () => {
  it('does not read or write an anonymous or cross-organization preference', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value) }, dispatchEvent: vi.fn() })
    expect(dashboardExperienceKey(undefined, 'org')).toBeNull()
    expect(dashboardExperienceKey('user', undefined)).toBeNull()
    const key = dashboardExperienceKey('alice', 'one')!
    writeDashboardExperience(key, 'platform')
    expect(readDashboardExperience(key)).toBe('platform')
    expect(readDashboardExperience(dashboardExperienceKey('bob', 'one'))).toBe('my-ai')
    expect(readDashboardExperience(dashboardExperienceKey('alice', 'two'))).toBe('my-ai')
    writeDashboardExperience(null, 'platform')
    expect(data.size).toBe(1)
  })
  it('keeps a reversible in-memory choice when browser storage is unavailable', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => { throw new Error('unavailable') }, setItem: () => { throw new Error('unavailable') } }, dispatchEvent: vi.fn() })
    const key = dashboardExperienceKey('private-user', 'one')!
    writeDashboardExperience(key, 'platform'); expect(readDashboardExperience(key)).toBe('platform')
    writeDashboardExperience(key, 'my-ai'); expect(readDashboardExperience(key)).toBe('my-ai')
  })
})
