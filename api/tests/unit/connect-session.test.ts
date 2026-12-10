import { describe, it, expect } from 'vitest'
import { completeConnectSession, failConnectSession, generateConnectToken, hashConnectToken } from '@weavz/core/connections'

describe('Connect Session — Token Generation', () => {
  it('generateConnectToken returns cst_ prefix', () => {
    const { plainToken, tokenHash } = generateConnectToken()
    expect(plainToken).toMatch(/^cst_/)
    expect(plainToken.length).toBeGreaterThan(10)
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('generates unique tokens', () => {
    const a = generateConnectToken()
    const b = generateConnectToken()
    expect(a.plainToken).not.toBe(b.plainToken)
    expect(a.tokenHash).not.toBe(b.tokenHash)
  })

  it('hash is deterministic for same token', () => {
    const { plainToken, tokenHash } = generateConnectToken()
    const rehashed = hashConnectToken(plainToken)
    expect(rehashed).toBe(tokenHash)
  })

  it('hashConnectToken produces SHA-256 hex', () => {
    const hash = hashConnectToken('cst_test_token_value')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('different tokens produce different hashes', () => {
    const h1 = hashConnectToken('cst_token_a')
    const h2 = hashConnectToken('cst_token_b')
    expect(h1).not.toBe(h2)
  })

  it('token contains enough entropy (>= 40 chars total)', () => {
    const { plainToken } = generateConnectToken()
    // cst_ prefix (4 chars) + 32 bytes base64url (~43 chars) = ~47 chars total
    expect(plainToken.length).toBeGreaterThanOrEqual(40)
  })
})

describe('Connect Session — State Updates', () => {
  function createUpdateCaptureDb(session = { status: 'CONNECTING', expiresAt: new Date(Date.now() + 60_000) }) {
    const updates: unknown[] = []
    const whereCalls: unknown[] = []
    const chain = {
      set(values: unknown) {
        updates.push(values)
        return chain
      },
      where(condition: unknown) {
        whereCalls.push(condition)
        return Promise.resolve([])
      },
    }

    return {
      db: {
        update: () => chain,
        select: () => {
          const read: any = { from: () => read, where: () => read, limit: () => read, for: () => read,
            then: (resolve: any, reject: any) => Promise.resolve([session]).then(resolve, reject) }
          return read
        },
      } as any,
      updates,
      whereCalls,
    }
  }

  it('completeConnectSession records the connection and clears stale errors', async () => {
    const { db, updates } = createUpdateCaptureDb()

    await completeConnectSession(db, '550e8400-e29b-41d4-a716-446655440001', '550e8400-e29b-41d4-a716-446655440002')

    expect(updates).toEqual([{
      status: 'COMPLETED',
      connectionId: '550e8400-e29b-41d4-a716-446655440002',
      error: null,
    }])
  })

  it.each(['COMPLETED', 'FAILED'])('rejects %s session completion before writes', async status => {
    const { db, updates } = createUpdateCaptureDb({ status, expiresAt: new Date(Date.now() + 60_000) })
    await expect(completeConnectSession(db, 'session', 'connection')).rejects.toThrow('no longer available')
    expect(updates).toEqual([])
  })

  it('rejects expired completion before writes', async () => {
    const { db, updates } = createUpdateCaptureDb({ status: 'CONNECTING', expiresAt: new Date(Date.now() - 1) })
    await expect(completeConnectSession(db, 'session', 'connection')).rejects.toThrow('no longer available')
    expect(updates).toEqual([])
  })

  it('failConnectSession records a failure through the guarded update path', async () => {
    const { db, updates, whereCalls } = createUpdateCaptureDb()

    await failConnectSession(db, '550e8400-e29b-41d4-a716-446655440001', 'Connection failed')

    expect(updates).toEqual([{ status: 'FAILED', error: 'Connection failed' }])
    expect(whereCalls).toHaveLength(1)
  })
})
