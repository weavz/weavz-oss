import { describe, expect, it, vi } from 'vitest'
import type { Logger } from '@weavz/core/observability'
import { createAuth } from '@weavz/core/auth'
import type { Auth } from '@weavz/core/auth'
import { HTTPException } from 'hono/http-exception'
import { createMockDb, createMockRuntime, createTestApp } from '../helpers'
import { recordAuthFailure } from '../../src/lib/observability/auth-failure'

describe('sign-in failure observability', () => {
  it('records only allowlisted categories without copying response data', async () => {
    const warn = vi.fn()
    const logger = { warn } as unknown as Logger
    const response = Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'private data' }, { status: 401 })
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-in/email', response)
    expect(warn).toHaveBeenCalledWith('auth.sign_in.failed', { flow: 'email', category: 'invalid_credentials' })
    expect(await response.json()).toEqual({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'private data' })
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-in/social', Response.json({ code: 'private data' }, { status: 400 }))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social', category: 'other' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private data')
  })
  it('handles malformed and unavailable responses and ignores unrelated requests', async () => {
    const warn = vi.fn()
    const logger = { warn } as unknown as Logger
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-in/email', new Response('bad', { status: 429 }))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'email', category: 'rate_limited' })
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-in/social', new Response('bad', { status: 503 }))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social', category: 'unavailable' })
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-up/email', new Response('bad', { status: 400 }))
    await recordAuthFailure(logger, 'GET', '/api/auth/sign-in/email', new Response('bad', { status: 400 }))
    await recordAuthFailure(logger, 'POST', '/api/auth/sign-in/email', new Response('ok'))
    expect(warn).toHaveBeenCalledTimes(2)
  })
  it('categorizes callback failures without logging redirect contents', async () => {
    const warn = vi.fn()
    const logger = { warn } as unknown as Logger
    const callback = '/api/auth/callback/google'
    const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })
    await recordAuthFailure(logger, 'GET', callback, redirect('https://dashboard.example.test/login?error=state_mismatch&error_description=private-data'))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social_callback', category: 'session_expired_or_changed' })
    await recordAuthFailure(logger, 'GET', callback, redirect('/login?error=access_denied'))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social_callback', category: 'provider_denied' })
    await recordAuthFailure(logger, 'GET', callback, redirect('/login?error=private-data'))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social_callback', category: 'other' })
    await recordAuthFailure(logger, 'GET', callback, new Response(null, { status: 503 }))
    expect(warn).toHaveBeenLastCalledWith('auth.sign_in.failed', { flow: 'social_callback', category: 'unavailable' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-data')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('google')
    await recordAuthFailure(logger, 'GET', callback, redirect('/overview?error=access_denied'))
    await recordAuthFailure(logger, 'POST', callback, redirect('/login?error=access_denied'))
    await recordAuthFailure(logger, 'GET', '/api/auth/callback/unrecognized', redirect('/login?error=access_denied'))
    await recordAuthFailure(logger, 'GET', callback, redirect('/login'))
    expect(warn).toHaveBeenCalledTimes(4)
  })
  it('recognizes the real auth handler’s missing-state callback redirect', async () => {
    const baseUrl = 'https://api.example.test'
    const auth = createAuth(createMockDb(), {
      secret: 'synthetic-observability-secret-value', baseUrl, dashboardUrl: 'https://dashboard.example.test', trustedOrigins: [baseUrl],
    })
    const response = await auth.handler(new Request(`${baseUrl}/api/auth/callback/google`))
    expect(response.status).toBe(302)
    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('state_not_found')
    const warn = vi.fn()
    await recordAuthFailure({ warn } as unknown as Logger, 'GET', '/api/auth/callback/google', response)
    expect(warn).toHaveBeenCalledExactlyOnceWith('auth.sign_in.failed', { flow: 'social_callback', category: 'session_expired_or_changed' })
  })
  it('returns a generic 500 and logs only a bounded category when an auth callback throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const handler = vi.fn(async () => { throw new Error('private callback data synthetic-secret') })
      const app = createTestApp(createMockRuntime(), { auth: { handler } as unknown as Auth })
      const response = await app.request('/api/auth/callback/google?code=synthetic-secret')
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: 'Internal server error', code: 'INTERNAL_ERROR' })
      const entries = warn.mock.calls.map(([line]) => JSON.parse(String(line)))
      expect(entries).toContainEqual(expect.objectContaining({ message: 'auth.handler.failed', flow: 'social_callback', category: 'unexpected' }))
      expect(JSON.stringify([warn.mock.calls, log.mock.calls, error.mock.calls])).not.toContain('synthetic-secret')
      expect(JSON.stringify([warn.mock.calls, log.mock.calls, error.mock.calls])).not.toContain('private callback data')
    } finally {
      warn.mockRestore(); log.mockRestore(); error.mockRestore()
    }
  })
  it('preserves explicit HTTP errors thrown by the authentication handler', async () => {
    const app = createTestApp(createMockRuntime(), { auth: { handler: async () => { throw new HTTPException(403, { message: 'Forbidden' }) } } as unknown as Auth })
    const response = await app.request('/api/auth/sign-in/email', { method: 'POST' })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'Forbidden' })
  })
})
