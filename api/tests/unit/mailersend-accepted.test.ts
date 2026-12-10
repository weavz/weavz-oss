import { afterEach, describe, expect, it, vi } from 'vitest'
import { mailersend } from '../../../packages/core/src/integrations/mailersend'

afterEach(() => vi.unstubAllGlobals())
const run = () => mailersend.getAction('send_email')!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: { from: 'sender@example.com', to: 'recipient@example.com', subject: 'Hello', text: 'Welcome' } } as never)

describe('MailerSend accepted response handling', () => {
  it('preserves acceptance and a bounded diagnostic for malformed JSON without exposing the body', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('<html>private recipient@example.com</html>', { status: 202, headers: { 'x-message-id': 'message-1', 'x-send-paused': 'true' } }))
    vi.stubGlobal('fetch', fetch)
    const result = await run()
    expect(result).toEqual({ messageId: 'message-1', sendPaused: true, responseDiagnostic: 'Response details unavailable' })
    expect(JSON.stringify(result)).not.toContain('recipient@example.com')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('preserves acceptance if reading the response body fails', async () => {
    const response = new Response(null, { status: 202, headers: { 'x-message-id': 'message-2' } })
    vi.spyOn(response, 'text').mockRejectedValue(new Error('private transport details'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    expect(await run()).toEqual({ messageId: 'message-2', sendPaused: false, responseDiagnostic: 'Response details unavailable' })
  })
})
