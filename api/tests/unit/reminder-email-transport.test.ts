import { afterEach, describe, expect, it, vi } from 'vitest'
import { resendEmailProvider } from '@weavz/core/email'
import { productEmail } from '@weavz/core/product-email-templates'
import { preferenceUrl, verifyPreferenceToken } from '../../src/lib/product-emails'

const message = { to: 'owner@example.test', from: 'Weavz <notifications@updates.example.test>', replyTo: 'hello@example.test', subject: 'Check-in', html: '<p>Useful help</p>', text: 'Useful help', headers: { 'List-Unsubscribe': '<https://example.test/unsubscribe>' } }
afterEach(() => vi.unstubAllGlobals())
describe('separate opt-in reminder transport', () => {
  it('uses the official send endpoint, snake-case reply_to and a durable idempotency key', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ id: 'resend-receipt' }))
    vi.stubGlobal('fetch', fetcher)
    expect(await resendEmailProvider('fixture-send-only-key').send(message, 'outbox-event-id')).toEqual({ messageId: 'resend-receipt' })
    expect(fetcher.mock.calls[0][0]).toBe('https://api.resend.com/emails')
    const request = fetcher.mock.calls[0][1]
    expect(request.headers['Idempotency-Key']).toBe('outbox-event-id')
    expect(JSON.parse(request.body)).toMatchObject({ to: [message.to], reply_to: message.replyTo, headers: message.headers })
    expect(JSON.parse(request.body)).not.toHaveProperty('replyTo')
  })
  it.each([[400, 'failed'], [401, 'failed'], [403, 'failed'], [409, 'uncertain'], [422, 'failed'], [429, 'retry'], [500, 'uncertain'], [503, 'uncertain']])('classifies HTTP %s without leaking provider content', async (status, disposition) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'private recipient and token' }, { status: Number(status) })))
    await expect(resendEmailProvider('fixture').send(message, 'event')).rejects.toMatchObject({ disposition })
    await expect(resendEmailProvider('fixture').send(message, 'event')).rejects.not.toThrow('private recipient')
  })
  it('bounds a rate rejection, and treats disconnect/malformed success as ambiguous', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({}, { status: 429, headers: { 'retry-after': '12' } }))
    vi.stubGlobal('fetch', fetcher)
    await expect(resendEmailProvider('fixture').send(message, 'event')).rejects.toMatchObject({ disposition: 'retry', retryAfterMs: 12000 })
    fetcher.mockRejectedValueOnce(new Error('private socket info'))
    await expect(resendEmailProvider('fixture').send(message, 'event')).rejects.toMatchObject({ disposition: 'uncertain', code: 'send_interrupted' })
    fetcher.mockResolvedValueOnce(Response.json({}))
    await expect(resendEmailProvider('fixture').send(message, 'event')).rejects.toMatchObject({ disposition: 'uncertain', code: 'missing_receipt' })
  })
  it('requires a company address and visible unsubscribe before rendering a reminder', () => {
    const input = { kind: 'return_reminder' as const, name: 'Alex', dashboardUrl: 'https://dashboard.weavz.io' }
    expect(() => productEmail(input)).toThrow('footer is required')
    const content = productEmail({ ...input, unsubscribeUrl: 'https://platform.example.test/preferences', postalAddress: 'Fixture <address>' })
    expect(content.html).toContain('Fixture &lt;address&gt;')
    expect(content.html).toContain('Unsubscribe from reminders')
    expect(content.text).toContain('Fixture <address>')
    expect(content.html).toContain('https://weavz.io/icon-512.png')
  })
  it('binds unsubscribe signatures to channel while preserving old workspace links', async () => {
    const id = crypto.randomUUID()
    const workspace = new URL(await preferenceUrl('https://platform.example.test', id, 'fixture'))
    const reminders = new URL(await preferenceUrl('https://platform.example.test', id, 'fixture', 'reminders'))
    expect(await verifyPreferenceToken(id, workspace.searchParams.get('signature')!, 'fixture')).toBe(true)
    expect(await verifyPreferenceToken(id, workspace.searchParams.get('signature')!, 'fixture', 'reminders')).toBe(false)
    expect(await verifyPreferenceToken(id, reminders.searchParams.get('signature')!, 'fixture', 'reminders')).toBe(true)
    expect(await verifyPreferenceToken(id, reminders.searchParams.get('signature')!, 'fixture')).toBe(false)
  })
})
