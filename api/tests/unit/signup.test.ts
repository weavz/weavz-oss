import { describe, expect, it, vi } from 'vitest'
import { createAuth } from '@weavz/core/auth'
import { createMockRuntime, createTestApp } from '../helpers'

function createAuthDbMock() {
  return {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
  } as any
}

describe('direct signup', () => {
  it('reaches the BetterAuth signup handler instead of a waitlist gate', async () => {
    const runtime = createMockRuntime({
      selectResult: [],
      insertResult: [],
    })
    const app = createTestApp(runtime)

    const res = await app.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'new@customer.io',
        name: 'New Customer',
        password: 'password123',
      }),
    })

    expect(res.status).toBe(503)
    const json = await res.json() as any
    expect(json.error).toBe('Auth not configured')
  })

  it('keeps signup verification email enabled and does not query waitlist state', async () => {
    const db = createAuthDbMock()
    const auth = createAuth(db, {
      secret: 'x'.repeat(32),
      baseUrl: 'http://localhost:3000',
      trustedOrigins: ['http://localhost:3001'],
    }) as any

    expect(auth.options.emailVerification.sendOnSignUp).toBe(true)
    expect(auth.options.emailVerification.sendVerificationEmail).toEqual(expect.any(Function))

    const beforeCreate = auth.options.databaseHooks.user.create.before
    await expect(beforeCreate({ email: ' NEW@CUSTOMER.IO ' })).resolves.toEqual({
      data: { email: 'new@customer.io' },
    })
    expect(db.select).not.toHaveBeenCalled()
    expect(db.insert).not.toHaveBeenCalled()
    expect(db.update).not.toHaveBeenCalled()
  })
})
