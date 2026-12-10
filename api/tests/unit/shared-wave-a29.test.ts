import { afterEach, describe, expect, it, vi } from 'vitest'
import { kontentAi } from '../../../packages/core/src/integrations/kontent-ai'
import { krakenIo } from '../../../packages/core/src/integrations/kraken-io'
import { laGrowthMachine } from '../../../packages/core/src/integrations/la-growth-machine'
import { landbot } from '../../../packages/core/src/integrations/landbot'
const original = globalThis.fetch
const secret = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: kontentAi, action: 'list_items', auth: { type: 'CUSTOM_AUTH', props: { environmentId: '12345678-1234-1234-1234-123456789abc', apiKey: 'test-key' } }, propsValue: { continuation: 'next-page' } },
 { piece: krakenIo, action: 'optimize_image', auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', apiSecret: 'test-key' } }, propsValue: { url: 'https://example.com/a.png', lossy: true } },
 { piece: laGrowthMachine, action: 'create_audience', auth: secret, propsValue: { name: 'Prospects' } },
 { piece: landbot, action: 'send_text', auth: secret, propsValue: { customerId: '42', message: 'Hello' } },
]
describe('Shared wave A29', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirects before reading`, async () => { const r = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(r, 'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} uses stored authentication and correct request`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"success":true,"kraked_url":"https://cdn.example/a"}', { headers: { 'x-continuation': 'page2' } })); globalThis.fetch = f; const result = await (x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue }); const [url,o] = f.mock.calls[0]; expect(url).not.toContain('test-key'); if (x.action === 'list_items') { expect(o.headers.Authorization).toBe('Bearer test-key'); expect(o.headers['x-continuation']).toBe('next-page'); expect(result.continuation).toBe('page2') } if (x.action === 'optimize_image') { expect(JSON.parse(o.body).auth.api_secret).toBe('test-key'); expect(result.kraked_url).toBe('https://cdn.example/a') } if (x.action === 'create_audience') { expect(url).toContain('/flow/audiences/create'); expect(o.headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(o.body)).toEqual({ name:'Prospects' }) } if (x.action === 'send_text') { expect(url).toBe('https://api.landbot.io/v1/customers/42/send_text/'); expect(o.headers.Authorization).toBe('Token test-key'); expect(JSON.parse(o.body)).toEqual({ message:'Hello' }) } })
 }
})
