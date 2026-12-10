import { describe, it, expect } from 'vitest'
import {
  transition,
  authorityFor,
  isTerminal,
  gating,
  type HandoffEvent,
} from './handoff'
import { isHostAllowed, denyByDefault, isCdpCommandAllowed } from './policy'
import type { HandoffState } from './types'

describe('handoff state machine', () => {
  it('maps each state to the correct input authority', () => {
    expect(authorityFor('agent')).toBe('agent')
    expect(authorityFor('user')).toBe('user')
    expect(authorityFor('paused')).toBe('none')
    expect(authorityFor('revoked')).toBe('none')
  })

  it('allows the core handoff transitions and records audit', () => {
    const toUser = transition('agent', 'to_user', { actor: 'operator' })
    expect(toUser.ok).toBe(true)
    if (toUser.ok) {
      expect(toUser.to).toBe('user')
      expect(toUser.noop).toBe(false)
      expect(toUser.audit.event).toBe('handoff.to_user')
      expect(toUser.audit.authority).toBe('user')
      expect(toUser.audit.actor).toBe('operator')
    }

    expect(pluck(transition('user', 'to_agent'))).toBe('agent')
    expect(pluck(transition('agent', 'pause'))).toBe('paused')
    expect(pluck(transition('paused', 'to_agent'))).toBe('agent')
    expect(pluck(transition('paused', 'to_user'))).toBe('user')
    expect(pluck(transition('user', 'revoke'))).toBe('revoked')
    expect(pluck(transition('agent', 'revoke'))).toBe('revoked')
  })

  it('treats requesting the current state as an idempotent no-op', () => {
    const r = transition('agent', 'to_agent')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.to).toBe('agent')
      expect(r.noop).toBe(true)
      expect(r.audit.detail).toMatchObject({ noop: true })
    }
  })

  it('rejects every non-revoke transition out of the terminal revoked state', () => {
    const events: HandoffEvent[] = ['to_agent', 'to_user', 'pause']
    for (const event of events) {
      const r = transition('revoked', event)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason).toMatch(/terminal/)
    }
  })

  it('treats revoking an already-revoked session as an idempotent no-op', () => {
    const r = transition('revoked', 'revoke')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.to).toBe('revoked')
      expect(r.noop).toBe(true)
    }
  })

  it('exposes consistent gating guards', () => {
    expect(gating.agentMayDrive('agent')).toBe(true)
    expect(gating.agentMayDrive('user')).toBe(false)
    expect(gating.userMayDrive('user')).toBe(true)
    expect(gating.userMayDrive('agent')).toBe(false)
    expect(gating.viewerMayWatch('agent')).toBe(true)
    expect(gating.viewerMayWatch('user')).toBe(true)
    expect(gating.viewerMayWatch('paused')).toBe(true)
    expect(gating.viewerMayWatch('revoked')).toBe(false)
  })

  it('marks only revoked as terminal', () => {
    const states: HandoffState[] = ['agent', 'user', 'paused', 'revoked']
    expect(states.filter(isTerminal)).toEqual(['revoked'])
  })
})

describe('egress policy', () => {
  it('deny-by-default allows only listed hosts (exact + wildcard)', () => {
    const policy = denyByDefault(['api.stripe.com', '*.example.com'])
    expect(isHostAllowed('api.stripe.com', policy)).toBe(true)
    expect(isHostAllowed('docs.example.com', policy)).toBe(true)
    expect(isHostAllowed('example.com', policy)).toBe(false) // wildcard requires a subdomain
    expect(isHostAllowed('evil.com', policy)).toBe(false)
  })

  it('denied hosts win in every mode', () => {
    expect(isHostAllowed('evil.com', { mode: 'open', deniedHosts: ['evil.com'] })).toBe(false)
    expect(isHostAllowed('ok.com', { mode: 'open', deniedHosts: ['evil.com'] })).toBe(true)
    expect(
      isHostAllowed('api.stripe.com', {
        mode: 'allowlist',
        allowedHosts: ['api.stripe.com'],
        deniedHosts: ['api.stripe.com'],
      }),
    ).toBe(false)
  })
})

describe('cdp command policy (BYOB relay choke point)', () => {
  it('blocks credential exfiltration when enabled', () => {
    const policy = { blockCredentialExfiltration: true }
    expect(isCdpCommandAllowed('Page.navigate', policy)).toBe(true)
    expect(isCdpCommandAllowed('Network.getAllCookies', policy)).toBe(false)
    expect(isCdpCommandAllowed('Storage.getCookies', policy)).toBe(false)
  })

  it('allows everything by default (container backend trusts the agent)', () => {
    expect(isCdpCommandAllowed('Network.getAllCookies')).toBe(true)
  })
})

function pluck(r: ReturnType<typeof transition>): HandoffState | undefined {
  return r.ok ? r.to : undefined
}
