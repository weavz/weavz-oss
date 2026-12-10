import { describe, expect, it } from 'vitest'
import { appStatusText, clientSetupText, firstSuccessText, visibleFirstRunSnapshot, visibleGuideDismissal } from '../../../dashboard/src/lib/first-run-status'

describe('first-run status copy', () => {
  it('waits for the new scope’s guide preference rather than reusing the previous one', () => {
    const previous = { key: 'user-a:project-a:workspace-a', dismissed: true }
    expect(visibleGuideDismissal(previous, previous.key)).toBe(true)
    expect(visibleGuideDismissal(previous, 'user-a:project-a:workspace-b')).toBeNull()
    expect(visibleGuideDismissal(previous, 'user-b:project-a:workspace-a')).toBeNull()
    expect(visibleGuideDismissal({ key: 'user-a:project-a:workspace-b', dismissed: false }, 'user-a:project-a:workspace-b')).toBe(false)
  })
  it('distinguishes loading, unavailable, empty and ready apps', () => {
    expect(appStatusText({ state: 'loading' })).toContain('Checking')
    expect(appStatusText({ state: 'error' })).toContain('unavailable')
    expect(appStatusText({ state: 'loaded', value: 0 })).toContain('Connect an account')
    expect(appStatusText({ state: 'loaded', value: 1 })).toContain('1 app is ready')
  })
  it('does not present an unavailable first-use check as an incomplete task', () => {
    expect(firstSuccessText({ state: 'loading' })).toContain('Checking')
    expect(firstSuccessText({ state: 'error' })).toContain('unavailable')
    expect(firstSuccessText({ state: 'loaded', value: { verified: false } })).toContain('Ask your AI')
    expect(firstSuccessText({ state: 'loaded', value: { verified: true } })).toContain('succeeded')
  })
  it('distinguishes a successful client call from identifying the client whose instructions were copied', () => {
    expect(clientSetupText('Codex', { state: 'loading' })).toContain('Client connection is not verified')
    expect(clientSetupText('Codex', { state: 'loaded', value: { verified: false } })).not.toContain('successful tool call')
    expect(clientSetupText('Codex', { state: 'loaded', value: { verified: true } })).toBe('Codex setup information copied. A client made a successful tool call; its identity is not verified here.')
    expect(clientSetupText(undefined, { state: 'loaded', value: { verified: true } })).toContain('A client made a successful tool call')
  })
  it('does not display another identity or workspace’s setup status during a switch', () => {
    const previous = { scope: 'user-a:project-a:workspace-a', apps: { state: 'loaded' as const, value: 2 }, firstSuccess: { state: 'loaded' as const, value: { verified: true, eventId: 'old-event' } }, pending: 3, statusError: true }
    expect(visibleFirstRunSnapshot(previous, previous.scope)).toEqual(previous)
    expect(visibleFirstRunSnapshot(previous, 'user-a:project-a:workspace-b')).toEqual({ scope: 'user-a:project-a:workspace-b', apps: { state: 'loading' }, firstSuccess: { state: 'loading' }, pending: null, statusError: false })
    expect(visibleFirstRunSnapshot(previous, 'user-b:project-a:workspace-a').firstSuccess).toEqual({ state: 'loading' })
  })
})
