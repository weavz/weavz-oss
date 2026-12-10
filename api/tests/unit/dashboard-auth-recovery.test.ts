import { describe, expect, it } from 'vitest'
import { authRecovery } from '../../../dashboard/src/lib/auth-recovery'

describe('sign-in recovery messages', () => {
  it('distinguishes verification, incorrect credentials, and unavailable service', () => {
    expect(authRecovery({ code: 'EMAIL_NOT_VERIFIED' }).kind).toBe('verify-email')
    expect(authRecovery({ code: 'INVALID_EMAIL_OR_PASSWORD' }).kind).toBe('credentials')
    expect(authRecovery({ status: 503 }).kind).toBe('unavailable')
    expect(authRecovery({ status: 0 }).kind).toBe('unavailable')
  })
  it('does not expose server error text or infer an account exists', () => {
    const result = authRecovery({ message: 'internal secret or account identifier' })
    expect(result.kind).toBe('unknown')
    expect(JSON.stringify(result)).not.toContain('internal secret')
  })
})
