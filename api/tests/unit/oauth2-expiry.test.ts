import { describe, it, expect } from 'vitest'
import { isOAuth2TokenExpired } from '../../../packages/core/src/types'

describe('OAuth2 expiry checks', () => {
  it('treats expires_in=0 as expired', () => {
    expect(isOAuth2TokenExpired({
      access_token: 'token',
      expires_in: 0,
      claimed_at: Math.floor(Date.now() / 1000),
      token_url: 'https://example.com/token',
    })).toBe(true)
  })

  it('does not expire tokens without expiry metadata', () => {
    expect(isOAuth2TokenExpired({
      access_token: 'token',
      claimed_at: Math.floor(Date.now() / 1000),
      token_url: 'https://example.com/token',
    })).toBe(false)
  })
})
