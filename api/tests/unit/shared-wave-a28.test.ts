import { afterEach, describe, expect, it, vi } from 'vitest'
import { keenable } from '../../../packages/core/src/integrations/keenable'
import { keyzy } from '../../../packages/core/src/integrations/keyzy'
import { kickbox } from '../../../packages/core/src/integrations/kickbox'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: keenable, action: 'search', auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { query: 'example', maxResults: 4 } },
 { piece: keenable, action: 'fetch_page', auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { url: 'https://example.com/page', maxChars: 1000 } },
 { piece: kickbox, action: 'verify_email', auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { email: 'person@example.com' } },
 { piece: keyzy, action: 'validate_license', auth: { type: 'CUSTOM_AUTH', props: { appId: 'id', apiKey: 'secret' } }, propsValue: { serial: 'license', code: 'product', hostId: 'host' } },
]
describe('Shared wave A28', () => {
 for (const x of cases) {
  it(`${x.action} rejects redirects without reading`, async () => { const r = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(r, 'json'); const f = vi.fn().mockResolvedValue(r); globalThis.fetch = f; await expect((x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(f.mock.calls[0][1].redirect).toBe('manual'); expect(json).not.toHaveBeenCalled() })
  it(`${x.action} uses stored credentials without putting them in URLs`, async () => { const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({ auth: x.auth, propsValue: x.propsValue }); expect(f.mock.calls[0][0]).not.toContain('secret'); if (x.action === 'validate_license') { expect(f.mock.calls[0][1].headers['User-Agent']).toBe('Weavz/1.0'); expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ app_id: 'id', api_key: 'secret', serial: 'license', code: 'product', version: '2.0', host_id: 'host' }); } else if (x.action === 'verify_email') expect(f.mock.calls[0][1].headers.Authorization).toBe('token secret'); else expect(f.mock.calls[0][1].headers['X-API-Key']).toBe('secret') })
 }
 it('rejects page URLs with embedded credentials or query', async () => { const f = vi.fn(); globalThis.fetch = f; await expect((keenable as any)._actions.fetch_page.run({ auth: cases[0].auth, propsValue: { url: 'https://example.com/?token=secret' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
})
