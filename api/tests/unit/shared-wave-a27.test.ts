import { afterEach, describe, expect, it, vi } from 'vitest'
import { jev } from '../../../packages/core/src/integrations/jev'
import { jigsawstack } from '../../../packages/core/src/integrations/jigsawstack'
import { jibble } from '../../../packages/core/src/integrations/jibble'
import { jungleScout } from '../../../packages/core/src/integrations/jungle-scout'
const original = globalThis.fetch
const secret = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const jibbleAuth = { type: 'CUSTOM_AUTH', props: { clientId: 'id', clientSecret: 'secret' } }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: jev, action: 'evaluate', auth: secret, propsValue: { model: 'jev-latest', state: 'hello', questions: { q: { type: 'noul', instructions: 'Is this a greeting?' } } }, header: 'Authorization', value: 'Bearer test-key' },
 { piece: jigsawstack, action: 'summarize', auth: secret, propsValue: { text: 'Hello world', type: 'text' }, header: 'x-api-key', value: 'test-key' },
 { piece: jungleScout, action: 'search_products', auth: { type: 'CUSTOM_AUTH', props: { keyName: 'name', apiKey: 'test-key' } }, propsValue: { marketplace: 'us', keyword: 'lamp' }, header: 'Authorization', value: 'name:test-key' },
]
describe('Shared wave A27', () => {
 for (const x of cases) {
  it(`${x.action} uses stored credentials and a documented body`, async () => { const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue }); const [url, options] = f.mock.calls[0]; expect(url).not.toContain('test-key'); expect(options.redirect).toBe('manual'); expect(options.headers[x.header]).toBe(x.value); if (x.action === 'evaluate') expect(JSON.parse(options.body).questions.q.type).toBe('noul'); if (x.action === 'summarize') expect(JSON.parse(options.body).type).toBe('text'); if (x.action === 'search_products') expect(JSON.parse(options.body).data.attributes.include_keywords).toEqual(['lamp']) })
  it(`${x.action} rejects redirects without reading bodies`, async () => { const response = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(response, 'json'); globalThis.fetch = vi.fn().mockResolvedValue(response); await expect((x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled() })
 }
 it('exchanges Jibble client credentials then creates an activity', async () => { const f = vi.fn().mockResolvedValueOnce(new Response('{"access_token":"access"}')).mockResolvedValueOnce(new Response('{"id":"1"}')); globalThis.fetch = f; await (jibble as any)._actions.create_activity.run({ auth: jibbleAuth, propsValue: { name: 'Research' } }); expect(f.mock.calls[0][0]).toBe('https://identity.prod.jibble.io/connect/token'); expect(new URLSearchParams(f.mock.calls[0][1].body).get('client_secret')).toBe('secret'); expect(f.mock.calls[1][0]).toBe('https://workspace.prod.jibble.io/v1/Activities'); expect(f.mock.calls[1][1].headers.Authorization).toBe('Bearer access'); expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ name: 'Research' }); expect(f.mock.calls.map(x => x[1].redirect)).toEqual(['manual','manual']) })
 it('never reads a Jibble token redirect or calls the workspace endpoint', async () => { const response = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(response, 'json'); const f = vi.fn().mockResolvedValue(response); globalThis.fetch = f; await expect((jibble as any)._actions.list_projects.run({ auth: jibbleAuth, propsValue: {} })).rejects.toThrow('302'); expect(f).toHaveBeenCalledTimes(1); expect(json).not.toHaveBeenCalled() })
 it('rejects Jibble API redirects before parsing', async () => { const response = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(response, 'json'); const f = vi.fn().mockResolvedValueOnce(new Response('{"access_token":"access"}')).mockResolvedValueOnce(response); globalThis.fetch = f; await expect((jibble as any)._actions.list_projects.run({ auth: jibbleAuth, propsValue: {} })).rejects.toThrow('302'); expect(f).toHaveBeenCalledTimes(2); expect(json).not.toHaveBeenCalled() })
})
