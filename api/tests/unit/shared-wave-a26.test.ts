import { afterEach, describe, expect, it, vi } from 'vitest'
import { interzoid } from '../../../packages/core/src/integrations/interzoid'
import { ip2locationIo } from '../../../packages/core/src/integrations/ip2location-io'
import { ip2whois } from '../../../packages/core/src/integrations/ip2whois'
const original = globalThis.fetch
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 { piece: interzoid, action: 'get_company_match', propsValue: { company: 'ACME & Co', algorithm: 'model-v4-wide' }, host: 'api.interzoid.com', header: 'x-api-key', credential: 'test-key' },
 { piece: ip2locationIo, action: 'lookup_ip', propsValue: { ip: '2001:db8::1' }, host: 'api.ip2location.io', header: 'Authorization', credential: 'Bearer test-key' },
 { piece: ip2whois, action: 'lookup_domain', propsValue: { domain: 'example.com' }, host: 'api.ip2whois.com', header: 'Authorization', credential: 'Bearer test-key' },
 { piece: ip2whois, action: 'list_hosted_domains', propsValue: { ip: '8.8.8.8', page: 2 }, host: 'domains.ip2whois.com', header: 'Authorization', credential: 'Bearer test-key' },
]
describe('Shared wave A26', () => {
 for (const testCase of cases) {
  it(`${testCase.action} sends stored auth only in a header`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"ok":true}')); globalThis.fetch = f; await (testCase.piece as any)._actions[testCase.action].run({ auth, propsValue: testCase.propsValue }); const [url, options] = f.mock.calls[0]; expect(new URL(url).hostname).toBe(testCase.host); expect(url).not.toContain('test-key'); expect(options.headers[testCase.header]).toBe(testCase.credential); expect(options.redirect).toBe('manual'); if (testCase.action === 'get_company_match') expect(new URL(url).searchParams.get('company')).toBe('ACME & Co'); if (testCase.action === 'list_hosted_domains') expect(new URL(url).searchParams.get('page')).toBe('2') })
  it(`${testCase.action} rejects redirects before reading the response`, async () => { const response = new Response(null, { status: 302, headers: { Location: 'https://untrusted.example' } }); const json = vi.spyOn(response, 'json'); globalThis.fetch = vi.fn().mockResolvedValue(response); await expect((testCase.piece as any)._actions[testCase.action].run({ auth, propsValue: testCase.propsValue })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled() })
 }
 it('rejects invalid page before making a request', async () => { const f = vi.fn(); globalThis.fetch = f; await expect((ip2whois as any)._actions.list_hosted_domains.run({ auth, propsValue: { ip: '8.8.8.8', page: 0 } })).rejects.toThrow('Invalid page'); expect(f).not.toHaveBeenCalled() })
})
