import { afterEach, expect, it, vi } from 'vitest'
import { elasticEmail } from '../../../packages/core/src/integrations/elastic-email'
const auth = { type: 'SECRET_TEXT', secret_text: 'secret' }
const run = (name: string, propsValue: Record<string, unknown>) => elasticEmail.getAction(name)!.run({ auth, propsValue } as never)
afterEach(() => vi.unstubAllGlobals())
it('creates a transactional contact with documented array payload and secure auth', async () => {
 const f = vi.fn().mockResolvedValue(new Response('[]')); vi.stubGlobal('fetch', f)
 await run('create_contact', { email: 'a@example.com', firstName: 'A' }); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual([{ Email: 'a@example.com', Status: 'Transactional', FirstName: 'A' }]); expect(f.mock.calls[0][1].headers['X-ElasticEmail-ApiKey']).toBe('secret'); expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('updates only provided contact fields', async () => {
 const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
 await run('update_contact', { email: 'a@example.com', lastName: 'B' }); expect(f.mock.calls[0][0]).toBe('https://api.elasticemail.com/v4/contacts/a%40example.com'); expect(f.mock.calls[0][1].method).toBe('PUT'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ LastName: 'B' })
})
it('uses precise list and suppression payloads', async () => {
 const f = vi.fn().mockImplementation(async () => new Response('[]')); vi.stubGlobal('fetch', f)
 await run('add_contact_to_list', { list: 'VIP list', email: 'a@example.com' }); expect(f.mock.calls[0][0]).toBe('https://api.elasticemail.com/v4/lists/VIP%20list/contacts'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ Emails: ['a@example.com'] })
 await run('unsubscribe_contact', { email: 'a@example.com' }); expect(JSON.parse(f.mock.calls[1][1].body)).toEqual(['a@example.com'])
})
it('creates campaigns as drafts and rejects unsafe identifiers without fetch', async () => {
 const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
 await run('create_campaign', { name: 'Campaign', list: 'VIP', from: 'a@example.com', subject: 'Hi', template: 'Welcome' }); expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ Status: 'Draft', Recipients: { ListNames: ['VIP'] } }); f.mockClear(); await expect(run('delete_campaign', { name: '../other' })).rejects.toThrow('Invalid'); expect(f).not.toHaveBeenCalled()
})
it('uses the documented pause endpoint and verb', async () => {
 const f = vi.fn().mockResolvedValue(new Response(null)); vi.stubGlobal('fetch', f)
 await run('pause_campaign', { name: 'Campaign' }); expect(f.mock.calls[0][0]).toBe('https://api.elasticemail.com/v4/campaigns/Campaign/pause'); expect(f.mock.calls[0][1].method).toBe('PUT')
})
