import { describe, expect, it } from 'vitest'
import { personalAppAuthState } from '../../src/lib/personal-app-auth'

describe('personal app authentication status', () => {
  const mixed = { authOptions: [{ key: 'none', type: 'NONE' }, { key: 'oauth', type: 'OAUTH2' }] }

  it('uses the same non-NONE default as execution', () => {
    expect(personalAppAuthState(mixed, null)).toEqual({ known: true, requiresConnection: true })
    expect(personalAppAuthState(mixed, 'none')).toEqual({ known: true, requiresConnection: false })
    expect(personalAppAuthState(mixed, 'oauth')).toEqual({ known: true, requiresConnection: true })
  })

  it('does not infer readiness from missing or inconsistent metadata', () => {
    expect(personalAppAuthState(mixed, 'removed')).toEqual({ known: false, requiresConnection: false })
    expect(personalAppAuthState(null, null)).toEqual({ known: false, requiresConnection: false })
    expect(personalAppAuthState({ authOptions: [], auth: { type: 'OAUTH2' } }, null)).toEqual({ known: false, requiresConnection: false })
    expect(personalAppAuthState({ authOptions: [] }, null)).toEqual({ known: true, requiresConnection: false })
  })
})
