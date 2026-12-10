import { afterEach, expect, it, vi } from 'vitest'
import { msg91 } from '../../../packages/core/src/integrations/msg91'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const action = (msg91 as any)._actions.send_sms
const context = { auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { template_id: 't1', mobile: '1234567890' } }
it('returns a bounded ambiguous outcome for unreadable success without exposing response content', async () => {
  for (const body of ['provider secret response', '', 'null', '[]']) {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(body, { status: 200 }))
    expect(await action.run(context)).toEqual({ status: 'unknown', responseDiagnostic: 'Provider response unavailable; message may have been sent.' })
  }
  const response = new Response(null, { status: 200 })
  vi.spyOn(response, 'text').mockRejectedValue(new Error('private failure'))
  globalThis.fetch = vi.fn().mockResolvedValue(response)
  expect(await action.run(context)).toEqual({ status: 'unknown', responseDiagnostic: 'Provider response unavailable; message may have been sent.' })
})
it('preserves documented JSON errors and successful request IDs', async () => {
  globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response('{"type":"error","message":"secret"}')).mockResolvedValueOnce(new Response('{"type":"success","request_id":"abc"}'))
  await expect(action.run(context)).rejects.toThrow('MSG91 reported an error.')
  expect(await action.run(context)).toEqual({ type: 'success', request_id: 'abc' })
})
it('rejects HTTP errors without disclosing response body', async () => {
  globalThis.fetch = vi.fn().mockResolvedValue(new Response('secret', { status: 400 }))
  await expect(action.run(context)).rejects.toThrow('MSG91 request failed (400).')
})
