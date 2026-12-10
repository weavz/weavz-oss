import { afterEach, describe, expect, it, vi } from 'vitest'
import { akta } from '../../../packages/core/src/integrations/akta'
const original = globalThis.fetch
const actions = akta._actions as Record<string, { run: (ctx: any) => Promise<any> }>
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Akta', () => {
  it('encodes a company query and sends API-key authentication', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"data":[]}')); globalThis.fetch = fetcher
    await actions.search_company.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { query: 'a & b' } })
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('query')).toBe('a & b')
    expect(fetcher.mock.calls[0][1].headers['x-api-key']).toBe('key')
  })
  it('posts addition requests with company and website', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"status":"pending"}')); globalThis.fetch = fetcher
    await actions.request_company_addition.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { company_name: 'Example', website: 'example.com' } })
    const [url, init] = fetcher.mock.calls[0]; expect(String(url)).toBe('https://api.akta.pro/api/v1/company/addition-requests/'); expect(init.method).toBe('POST'); expect(JSON.parse(init.body)).toEqual({ company_name: 'Example', website: 'example.com' })
  })
  it('surfaces provider failures', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('denied', { status: 403 }))
    await expect(actions.enrich_company.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { company: 'a', sections: 'firmographic' } })).rejects.toThrow('Akta API error (403)')
  })
})
