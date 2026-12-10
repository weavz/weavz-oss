import { afterEach, expect, it, vi } from 'vitest'
import { fullenrich } from '../../../packages/core/src/integrations/fullenrich'
const propsValue = { first_name: 'A', last_name: 'B', domain: 'example.org' }
const auth = { type: 'SECRET_TEXT', secret_text: 'secret-key' }
const start = (credential: unknown = auth) => fullenrich.getAction('enrich_work_email')!.run({ auth: credential, propsValue } as never)
afterEach(() => vi.unstubAllGlobals())
it.each(['network', 'server', 'bad json', 'invalid id'])('does not encourage retries for uncertain %s outcomes', async kind => {
 const f = vi.fn()
 if (kind === 'network') f.mockRejectedValue(new Error('secret-key'))
 else if (kind === 'server') f.mockResolvedValue(new Response('secret-key', { status: 503 }))
 else if (kind === 'bad json') f.mockResolvedValue(new Response('secret-key'))
 else f.mockResolvedValue(new Response('{"enrichment_id":"bad"}'))
 vi.stubGlobal('fetch', f)
 expect(await start()).toEqual({ status: 'unknown', message: 'The enrichment may have started and consumed credits. Check FullEnrich before retrying.' })
})
it.each([302, 400, 401])('fails clearly for HTTP %i', async status => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })))
 await expect(start()).rejects.toThrow(`FullEnrich request failed (${status})`)
})
it('rejects absent credentials before network access', async () => {
 const f = vi.fn(); vi.stubGlobal('fetch', f)
 await expect(start(null)).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
})
it('keeps read failures as errors', async () => {
 vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('secret-key')))
 await expect(fullenrich.getAction('get_enrichment')!.run({ auth, propsValue: { enrichment_id: '2db5ea61-1752-42cf-8ea1-ab1da060cd0a' } } as never)).rejects.toThrow('FullEnrich request failed.')
})
