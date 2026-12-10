import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthDiagnostics, sendAuthDiagnostic } from '../../../dashboard/src/lib/auth-diagnostics'
import { createMockRuntime, createTestApp } from '../helpers'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('bounded sign-in client diagnostics', () => {
  it('retains an unsent category until a later flush and deduplicates delivery', async () => {
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const queue = createAuthDiagnostics(send)
    await queue.record('email_client_error')
    expect(send).toHaveBeenCalledTimes(1)
    await queue.flush()
    await queue.record('email_client_error')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls).toEqual([['email_client_error'], ['email_client_error']])
  })
  it('sends only the category without cookies or referrer', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetcher)
    vi.stubEnv('VITE_API_URL', 'https://api.example.test')
    expect(await sendAuthDiagnostic('social_client_error')).toBe(true)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.example.test/api/v1/auth/client-diagnostics', expect.objectContaining({
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', body: '{"category":"social_client_error"}',
    }))
  })
  it('stops waiting for a stalled diagnostic so a later retry is possible', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })))
      const result = sendAuthDiagnostic('providers_unavailable')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await result).toBe(false)
    } finally { vi.useRealTimers() }
  })
  it('accepts only fixed categories from the dashboard origin and never logs supplied extra data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const runtime = createMockRuntime(); runtime.config.dashboardUrl = 'https://dashboard.example.test'
    const app = createTestApp(runtime)
    const headers = { Origin: 'https://dashboard.example.test', 'Content-Type': 'application/json' }
    const send = (body: string, extra = {}) => app.request('/api/v1/auth/client-diagnostics', { method: 'POST', headers: { ...headers, ...extra }, body })
    const preflight = await app.request('/api/v1/auth/client-diagnostics', { method: 'OPTIONS', headers: { Origin: headers.Origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(headers.Origin)
    const ok = await send('{"category":"email_client_error"}')
    expect(ok.status).toBe(204)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const entries = warn.mock.calls.map(([line]) => JSON.parse(String(line)))
    expect(entries).toContainEqual(expect.objectContaining({ message: 'auth.client.failed', category: 'email_client_error' }))
    expect((await send('{"category":"email_client_error","email":"private-fixture"}')).status).toBe(400)
    expect((await send('{"category":"private-fixture"}')).status).toBe(400)
    expect((await send('{"category":"email_client_error"}', { Origin: 'https://other.example.test' })).status).toBe(403)
    expect((await send('{"category":"email_client_error"}', { 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await send(JSON.stringify({ category: 'email_client_error', excess: 'x'.repeat(300) }))).status).toBe(413)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-fixture')
    expect(warn.mock.calls).toHaveLength(1)
  })
  it('rate limits diagnostics independently of sign-in', async () => {
    const runtime = createMockRuntime(); runtime.config.dashboardUrl = 'https://dashboard.example.test'
    const app = createTestApp(runtime)
    const send = () => app.request('/api/v1/auth/client-diagnostics', { method: 'POST', headers: { Origin: 'https://dashboard.example.test', 'Content-Type': 'application/json' }, body: '{"category":"providers_unavailable"}' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let index = 0; index < 15; index++) expect((await send()).status).toBe(204)
    expect((await send()).status).toBe(429)
    expect(warn).toHaveBeenCalledTimes(15)
    const signIn = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(signIn.status).toBe(503) // No auth configured; diagnostic traffic did not consume the sign-in quota.
  })
})
