import { afterEach, describe, expect, it, vi } from 'vitest'
import { logLocalVerificationUrl } from '../../../packages/core/src/auth/email'

afterEach(() => vi.restoreAllMocks())

describe('local verification email preview', () => {
  it.each(['http://127.0.0.1:43400', 'http://localhost:3000', 'https://[::1]:3000'])(
    'prints a usable verification link only for an unconfigured loopback mailer at %s', base => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const url = `${base}/api/auth/verify-email?token=synthetic-token&callbackURL=%2Fonboarding`
      logLocalVerificationUrl(url, base, false)
      expect(log).toHaveBeenCalledExactlyOnceWith(`[Email] Local verification link: ${url}`)
    },
  )

  it.each([
    ['https://platform.example.com/api/auth/verify-email?token=synthetic', 'https://platform.example.com', false],
    ['http://localhost.evil.example/api/auth/verify-email?token=synthetic', 'http://localhost.evil.example', false],
    ['http://127.0.0.1@evil.example/api/auth/verify-email?token=synthetic', 'http://127.0.0.1:43400', false],
    ['http://127.0.0.1:43401/api/auth/verify-email?token=synthetic', 'http://127.0.0.1:43400', false],
    ['http://127.0.0.1:43400/api/auth/reset-password?token=synthetic', 'http://127.0.0.1:43400', false],
    ['http://127.0.0.1:43400/api/auth/verify-email?token=synthetic', 'http://127.0.0.1:43400', true],
    ['file:///api/auth/verify-email?token=synthetic', 'file:///', false],
    ['invalid', 'http://127.0.0.1:43400', false],
    ['http://127.0.0.1:43400/api/auth/verify-email?token=synthetic', 'invalid', false],
  ] as const)('does not expose verification tokens outside the local preview boundary', (url, base, configured) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    logLocalVerificationUrl(url, base, configured)
    expect(log).not.toHaveBeenCalled()
  })
})
