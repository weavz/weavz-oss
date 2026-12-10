import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloudflareRestEmailProvider } from '@weavz/core/email'
import { emailPlainText, sendEmail, verificationEmail } from '@weavz/core/auth'
import { createMockRuntime, createTestApp } from '../helpers'
import { onRequestPost } from '../../../website/functions/api/contact'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
describe('Cloudflare notification transport and public contact', () => {
  it('sends existing account templates through the configured provider with useful text and reply-to', async () => {
    const send = vi.fn().mockResolvedValue({ messageId: 'native-receipt' })
    const content = verificationEmail('https://platform.weavz.io/api/auth/verify-email?token=fixture')
    await sendEmail({ name: 'cloudflare', send }, { to: 'owner@example.test', ...content })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ from: 'Weavz <notifications@notify.weavz.io>', replyTo: 'hello@weavz.io', text: expect.stringContaining('https://platform.weavz.io/api/auth/verify-email?token=fixture') }), expect.any(String))
    expect(emailPlainText('<p>A &amp; B</p><a href="https://example.test">Open</a>')).toContain('Open (https://example.test)')
  })
  it('does not report delivery when no provider is configured; local preview is explicit', async () => {
    await expect(sendEmail(undefined, { to: 'owner@example.test', subject: 'Test', html: 'private content' })).rejects.toThrow('not configured')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await sendEmail(undefined, { to: 'owner@example.test', subject: 'Test', html: 'private content' }, { requireConfigured: false })
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('private content'))
  })
  it('uses Cloudflare REST on Node without inventing a provider receipt ID', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ success: true, result: { queued: ['owner@example.test'] } }))
    vi.stubGlobal('fetch', fetcher)
    const provider = cloudflareRestEmailProvider('a'.repeat(32), 'fixture-token')
    const receipt = await provider.send({ to: 'owner@example.test', from: 'notify@example.test', replyTo: 'hello@example.test', subject: 'Test', html: '<p>Test</p>', text: 'Test' }, 'event')
    expect(receipt).toEqual({ messageId: null })
    expect(fetcher.mock.calls[0][0]).toBe(`https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/email/sending/send`)
    fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { permanent_bounces: ['owner@example.test'] } }))
    await expect(provider.send({ to: 'owner@example.test' } as any, 'event')).rejects.toMatchObject({ disposition: 'failed', code: 'permanent_bounce' })
  })
  it('validates, escapes and bounds public contact email; recipient is always the team', async () => {
    const runtime = createMockRuntime()
    const send = vi.fn().mockResolvedValue({ messageId: 'native-contact' })
    runtime.config.emailProvider = { name: 'cloudflare', send }
    const app = createTestApp(runtime)
    const input = { name: '<script>name</script>', email: 'customer@example.test', subject: 'Demo request', message: '<img src=x onerror=alert(1)>\nHelp with setup' }
    const request = (origin = 'https://weavz.io', body = input) => app.request('/api/public/contact', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1' }, body: JSON.stringify(body) })
    expect((await request('https://evil.example.test')).status).toBe(403)
    expect((await request('https://weavz.io', { ...input, email: 'invalid' })).status).toBe(400)
    expect((await request()).status).toBe(200)
    const message = send.mock.calls[0][0]
    expect(message.to).toBe('hello@weavz.io')
    expect(message.replyTo).toBe('customer@example.test')
    expect(message.html).toContain('&lt;script&gt;')
    expect(message.html).not.toContain('<img src=x')
    expect((await request()).status).toBe(200)
    expect((await request()).status).toBe(200)
    expect((await request()).status).toBe(429)
    const oversized = await request('https://weavz.io', { ...input, message: 'x'.repeat(25_000) })
    expect(oversized.status).toBe(413)
  })
  it('keeps the website form URL and forwards no browser cookies or credentials', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ success: true }))
    vi.stubGlobal('fetch', fetcher)
    const request = new Request('https://weavz.io/api/contact', { method: 'POST', headers: { Origin: 'https://weavz.io', Cookie: 'private-cookie', Authorization: 'private-token' }, body: JSON.stringify({ name: 'Test' }) })
    expect((await onRequestPost({ request })).status).toBe(200)
    expect(fetcher.mock.calls[0][0]).toBe('https://platform.weavz.io/api/public/contact')
    const headers = fetcher.mock.calls[0][1].headers as Headers
    expect(headers.has('Cookie')).toBe(false)
    expect(headers.has('Authorization')).toBe(false)
    const bad = new Request('https://weavz.io/api/contact', { method: 'POST', headers: { Origin: 'https://evil.example.test' } })
    expect((await onRequestPost({ request: bad })).status).toBe(403)
  })
})
