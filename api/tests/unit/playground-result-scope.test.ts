import { describe, expect, it } from 'vitest'
import { createTestingResultScope } from '../../../dashboard/src/lib/testing-result-scope'

describe('Testing result scope', () => {
  it('rejects a response after the user changes the request context', () => {
    const scope = createTestingResultScope()
    const original = scope.begin()
    expect(scope.isCurrent(original)).toBe(true)
    scope.invalidate()
    expect(scope.isCurrent(original)).toBe(false)
  })

  it('allows only the latest started request to update its output', () => {
    const scope = createTestingResultScope()
    const first = scope.begin()
    const second = scope.begin()
    expect(scope.isCurrent(first)).toBe(false)
    expect(scope.isCurrent(second)).toBe(true)
    scope.invalidate()
    expect(scope.isCurrent(second)).toBe(false)
  })
})
