import { afterEach, expect, it, vi } from 'vitest'
import { zigpoll } from '../../../packages/core/src/integrations/zigpoll'
import { zylvie } from '../../../packages/core/src/integrations/zylvie'
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }, original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
for (const [piece, action, props] of [[zigpoll, 'create_poll', { account: 'acct', title: 'Draft' }], [zylvie, 'create_coupon', { code: 'SAVE', type: 'percentage', amount: 10 }]] as const) {
  it(`${action} reports ambiguous creation for network, server and malformed responses`, async () => { globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response('bad')); for (let i = 0; i < 4; i++) { const v = await (piece as any)._actions[action].run({ auth, propsValue: props }); expect(v.status).toBe('unknown'); expect(v.message).toContain('before retrying') } })
  it(`${action} rejects redirects before reading the response`, async () => { const r = new Response(null, { status: 302 }), j = vi.spyOn(r, 'json'); globalThis.fetch = vi.fn().mockResolvedValue(r); await expect((piece as any)._actions[action].run({ auth, propsValue: props })).rejects.toThrow('302'); expect(j).not.toHaveBeenCalled() })
}
