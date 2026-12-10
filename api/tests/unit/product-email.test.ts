import { describe, expect, it, vi } from 'vitest'
import { cloudflareEmailProvider, EmailDeliveryError, type ProductEmailMessage } from '@weavz/core/email'
import { productEmail } from '@weavz/core/product-email-templates'
import { preferenceUrl, verifyPreferenceToken } from '../../src/lib/product-emails'

const message: ProductEmailMessage = { to: 'owner@example.test', from: 'notify@example.test', replyTo: 'hello@example.test', ...productEmail({ kind: 'welcome', name: 'Person', dashboardUrl: 'https://app.example.test' }) }
describe('portable product emails', () => {
  it('uses the structured Cloudflare binding and requires its acceptance receipt', async () => {
    const send = vi.fn().mockResolvedValue({ messageId: 'provider-receipt' })
    expect(await cloudflareEmailProvider({ send }).send(message, 'unique-event')).toEqual({ messageId: 'provider-receipt' })
    expect(send).toHaveBeenCalledWith(message)
    await expect(cloudflareEmailProvider({ send: async () => ({} as any) }).send(message, 'event')).rejects.toMatchObject({ disposition: 'uncertain' })
  })
  it.each([
    ['E_RATE_LIMIT_EXCEEDED', 'retry'], ['E_DAILY_LIMIT_EXCEEDED', 'retry'], ['E_RECIPIENT_SUPPRESSED', 'failed'],
    ['E_SENDER_NOT_VERIFIED', 'failed'], ['E_HEADER_NOT_ALLOWED', 'failed'], ['E_INTERNAL_SERVER_ERROR', 'uncertain'], ['E_DELIVERY_FAILED', 'uncertain'],
  ])('classifies %s without blind retries', async (code, disposition) => {
    const provider = cloudflareEmailProvider({ send: async () => { throw Object.assign(new Error('private provider body'), { code }) } })
    await expect(provider.send(message, 'event')).rejects.toMatchObject({ disposition })
    await expect(provider.send(message, 'event')).rejects.not.toThrow('private provider body')
  })
  it('bounds a hung binding and treats a timeout as ambiguous', async () => {
    vi.useFakeTimers()
    try {
      const send = cloudflareEmailProvider({ send: () => new Promise(() => {}) }).send(message, 'event')
      const assertion = expect(send).rejects.toMatchObject({ disposition: 'uncertain', code: 'send_timeout' })
      await vi.advanceTimersByTimeAsync(20_001)
      await assertion
    } finally { vi.useRealTimers() }
  })
  it.each(['welcome', 'workspace_ready', 'return_reminder'] as const)('%s has escaped content, HTML/text, useful help and no embedded credentials', kind => {
    const content = productEmail({ kind, name: '<script>bad</script>', postalAddress: 'Fixture address, Example City', workspaceName: '<img src=x onerror=alert(1)>', dashboardUrl: 'https://app.example.test/?x=a&y=b', unsubscribeUrl: 'https://example.test/email/preferences?id=test&signature=test' })
    expect(content.html).not.toContain('<script>')
    expect(content.html).not.toContain('<img src=x')
    expect(content.html).toContain('https://weavz.io/book-demo')
    expect(content.text).toContain('mailto:hello@weavz.io')
    expect(content.text).toContain('/docs/getting-started/quick-start')
    expect(content.html).toContain('lang="en"')
    expect(content.html.length).toBeLessThan(40_000)
    expect(content.html).not.toMatch(/mcp_|wvz_|cst_|<script|<iframe/)
  })
  it('signs purpose-specific, recipient-free preference links and rejects tampering', async () => {
    const id = crypto.randomUUID()
    const url = new URL(await preferenceUrl('https://platform.example.test', id, 'private-signing-key'))
    const value = url.searchParams.get('signature')!
    expect(await verifyPreferenceToken(id, value, 'private-signing-key')).toBe(true)
    expect(await verifyPreferenceToken(crypto.randomUUID(), value, 'private-signing-key')).toBe(false)
    expect(await verifyPreferenceToken(id, value, 'different-key')).toBe(false)
    expect(await verifyPreferenceToken(id, 'bad', 'private-signing-key')).toBe(false)
    expect(url.toString()).not.toContain('@')
  })
})
