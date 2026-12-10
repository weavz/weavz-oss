import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentsApi } from '../../../packages/core/src/integrations/currents-api'
import { cursor } from '../../../packages/core/src/integrations/cursor'
import { dnsfilter } from '../../../packages/core/src/integrations/dnsfilter'
import { dadata } from '../../../packages/core/src/integrations/dadata'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C10', () => {
  it('sends Currents search filters and bearer authentication', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"status":"ok","news":[]}')); vi.stubGlobal('fetch', f)
    await currentsApi.getAction('search_news')!.run({ auth, propsValue: { keywords: 'AI & tech', language: 'en', cursor: 'next' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.currentsapi.services/v2/search?keywords=AI+%26+tech&language=en&cursor=next', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
  })
  it('launches Cursor on a new branch and refuses credential-bearing repo URLs', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"agent":{"id":"bc-1"}}')); vi.stubGlobal('fetch', f)
    await cursor.getAction('launch_agent')!.run({ auth, propsValue: { repository_url: 'https://github.com/org/repo', starting_ref: 'main', prompt: 'Fix tests' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.cursor.com/v1/agents', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: JSON.stringify({ prompt: { text: 'Fix tests' }, repos: [{ url: 'https://github.com/org/repo', startingRef: 'main' }], workOnCurrentBranch: false, autoCreatePR: false }) }))
    f.mockClear()
    await expect(cursor.getAction('launch_agent')!.run({ auth, propsValue: { repository_url: 'https://user:pass@example.com/repo', prompt: 'x' } } as never)).rejects.toThrow('without credentials')
    await expect(cursor.getAction('get_agent')!.run({ auth, propsValue: { agent_id: '..' } } as never)).rejects.toThrow()
    expect(f).not.toHaveBeenCalled()
  })
  it('posts DNSFilter blocklist mutations with raw API token and rejects unsafe IDs', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"data":{}}')); vi.stubGlobal('fetch', f)
    await dnsfilter.getAction('add_block_domain')!.run({ auth, propsValue: { policy_id: '123', domain: 'example.org', note: 'test' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.dnsfilter.com/v1/policies/123/add_blacklist_domain', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'test-key' }), body: '{"domain":"example.org","note":"test","include_relationships":false}' }))
    f.mockClear(); await expect(dnsfilter.getAction('delete_policy')!.run({ auth, propsValue: { policy_id: '..' } } as never)).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  })
  it('sends DaData organization lookups with the Token header', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"suggestions":[]}')); vi.stubGlobal('fetch', f)
    await dadata.getAction('find_organization')!.run({ auth, propsValue: { query: '7707083893' } } as never)
    expect(f).toHaveBeenCalledWith('https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Token test-key' }), body: '{"query":"7707083893"}' }))
  })
  it('sanitizes provider error bodies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('test-key', { status: 401 })))
    await expect(cursor.getAction('list_agents')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('Cursor request failed (401)')
  })
})
