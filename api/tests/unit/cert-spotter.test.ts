import { afterEach, describe, expect, it, vi } from 'vitest'
import { certSpotter } from '../../../packages/core/src/integrations/cert-spotter'
const original = globalThis.fetch
const actions = certSpotter._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Cert Spotter', () => {
  it('uses bearer credentials and preserves repeated expansions', async () => { const f = vi.fn().mockResolvedValue(new Response('[]')); globalThis.fetch = f; await actions.list_certificate_issuances.run({ auth, propsValue: { domain: 'example.com', include_subdomains: true, expand: ['dns_names','issuer'] } }); const [url, init] = f.mock.calls[0]; expect(url.searchParams.getAll('expand')).toEqual(['dns_names','issuer']); expect(url.searchParams.get('include_subdomains')).toBe('true'); expect(init.headers.Authorization).toBe('Bearer key') })
  it('does not silently enable monitoring and handles empty deletion', async () => { const f = vi.fn().mockResolvedValue(new Response(null, {status:204})); globalThis.fetch = f; await actions.upsert_monitored_domain.run({auth,propsValue:{name:'.example.com',enabled:false}}); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({enabled:false}); await expect(actions.delete_monitored_domain.run({auth,propsValue:{name:'.example.com'}})).resolves.toEqual({success:true}) })
  it('rejects paths in domain names', async () => { await expect(actions.get_monitored_domain.run({auth,propsValue:{name:'example.com/../x'}})).rejects.toThrow('valid DNS') })
})
