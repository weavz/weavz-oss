import { describe, expect, it, vi } from 'vitest'
import { lookupTestingUserConnection, testingConnectionBlocked } from '../../../dashboard/src/lib/testing-user-connection'
import type { Connection, EndUser } from '../../../dashboard/src/lib/api'

const user = { id: 'user-1', workspaceId: 'workspace-1', externalId: 'customer-1' } as EndUser
const alias = { id: 'alias-1', authMethodKey: 'oauth' }
const connection = (id: string, overrides: Partial<Connection> = {}): Connection => ({
  id, externalId: id, displayName: id, integrationName: 'gmail', authMethodKey: 'oauth', type: 'OAUTH2', status: 'ACTIVE', scope: 'USER',
  workspaceId: user.workspaceId, endUserId: user.externalId, createdAt: '', updatedAt: '', ...overrides,
})
function lookup(connections: Connection[], returnedUser = user) {
  return {
    user: vi.fn().mockResolvedValue({ endUser: returnedUser, connections }),
    connection: vi.fn(async (id: string) => ({ connection: connections.find(item => item.id === id)! })),
  }
}

describe('selected customer connection check', () => {
  it('prefers the selected alias and checks authentication method and identity', async () => {
    const legacy = connection('legacy')
    const exact = connection('exact', { externalId: 'eu:user-1:wi:alias-1' })
    const otherMethod = connection('other', { authMethodKey: 'api-key' })
    expect(await lookupTestingUserConnection(lookup([legacy, otherMethod, exact]), user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'connected', connection: exact })
    expect(await lookupTestingUserConnection(lookup([otherMethod]), user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'not-connected' })
  })
  it('reports ambiguous fallback accounts rather than choosing one', async () => {
    expect(await lookupTestingUserConnection(lookup([connection('one'), connection('two')]), user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'ambiguous' })
  })
  it('does not report an expired or different-user account as connected', async () => {
    expect(await lookupTestingUserConnection(lookup([connection('expired', { status: 'EXPIRED' })]), user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'not-connected' })
    expect(await lookupTestingUserConnection(lookup([connection('other', { endUserId: 'other-customer' })]), user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'not-connected' })
  })
  it('does not use a user from a different workspace', async () => {
    const source = lookup([connection('one')], { ...user, workspaceId: 'other-workspace' })
    expect(await lookupTestingUserConnection(source, user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'unknown' })
    expect(source.connection).not.toHaveBeenCalled()
  })
  it('bounds reads and leaves oversized fallback sets unknown', async () => {
    const source = lookup(Array.from({ length: 21 }, (_, index) => connection(`account-${index}`)))
    expect(await lookupTestingUserConnection(source, user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'unknown' })
    expect(source.connection).toHaveBeenCalledTimes(20)
  })
  it('can identify an exact alias even when the fallback set exceeds the read limit', async () => {
    const exact = connection('exact', { externalId: 'eu:user-1:wi:alias-1' })
    const source = lookup([...Array.from({ length: 21 }, (_, index) => connection(`account-${index}`)), exact])
    expect(await lookupTestingUserConnection(source, user, user.workspaceId, 'gmail', alias)).toEqual({ state: 'connected', connection: exact })
    expect(source.connection).toHaveBeenCalledTimes(20)
  })
  it('keeps per-user tests blocked while identity is absent or status is ambiguous', () => {
    const base = { requires: true, strategy: 'per_user', hasUser: true, userState: 'connected' as const, hasWorkspaceConnection: false, hasConfiguredWorkspaceConnection: false, connectionsComplete: false, hasExplicitConnection: false }
    expect(testingConnectionBlocked({ ...base, hasUser: false })).toBe(true)
    expect(testingConnectionBlocked({ ...base, userState: 'checking' })).toBe(true)
    expect(testingConnectionBlocked({ ...base, userState: 'ambiguous' })).toBe(true)
    expect(testingConnectionBlocked({ ...base, userState: 'unknown' })).toBe(false)
    expect(testingConnectionBlocked(base)).toBe(false)
    expect(testingConnectionBlocked({ ...base, strategy: 'fixed', userState: 'checking', hasWorkspaceConnection: true, hasConfiguredWorkspaceConnection: true, connectionsComplete: true })).toBe(false)
    expect(testingConnectionBlocked({ ...base, strategy: 'fixed', hasConfiguredWorkspaceConnection: false })).toBe(true)
    expect(testingConnectionBlocked({ ...base, strategy: 'per_user_with_fallback', userState: 'not-connected' })).toBe(true)
    expect(testingConnectionBlocked({ ...base, strategy: 'per_user_with_fallback', userState: 'unknown' })).toBe(false)
  })
})
