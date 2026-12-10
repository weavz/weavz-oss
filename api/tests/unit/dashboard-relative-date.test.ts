import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatRelativeDate } from '../../../dashboard/src/lib/utils'

afterEach(() => vi.useRealTimers())
describe('dashboard approval deadlines', () => {
  it('distinguishes future expiry from elapsed activity timestamps', () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-11-15T19:00:00Z'))
    expect(formatRelativeDate('2026-11-15T20:00:00Z')).toBe('in 1h')
    expect(formatRelativeDate('2026-11-15T19:02:00Z')).toBe('in 2m')
    expect(formatRelativeDate('2026-11-15T19:00:30Z')).toBe('in less than a minute')
    expect(formatRelativeDate('2026-11-15T18:00:00Z')).toBe('1h ago')
    expect(formatRelativeDate('2026-11-15T18:58:00Z')).toBe('2m ago')
    expect(formatRelativeDate('2026-11-15T18:59:30Z')).toBe('just now')
  })
})
