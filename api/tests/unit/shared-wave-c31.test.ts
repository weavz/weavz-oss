import { afterEach, describe, expect, it, vi } from 'vitest'
import { mem } from '../../../packages/core/src/integrations/mem'
import { mem0 } from '../../../packages/core/src/integrations/mem0'
import { memberstack } from '../../../packages/core/src/integrations/memberstack'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const uuid = '123e4567-e89b-12d3-a456-426614174000'
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C31', () => {
 it('replaces Mem content using current version and encoded cursor pagination', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{}')); vi.stubGlobal('fetch', f)
  await mem.getAction('update_note')!.run({ auth, propsValue: { note_id: uuid, version: 3, content: '# New' } } as never)
  expect(f).toHaveBeenCalledWith(`https://api.mem.ai/v2/notes/${uuid}`, expect.objectContaining({ method: 'PATCH', redirect: 'manual', body: '{"content":"# New","version":3}' }))
  await mem.getAction('list_notes')!.run({ auth, propsValue: { next_page: 'abc+' } } as never); expect(f.mock.calls[1][0]).toBe('https://api.mem.ai/v2/notes?page=abc%2B')
 })
 it('creates asynchronous Mem0 memory and scopes search to a specific user', async () => {
  const f = vi.fn().mockImplementation(async () => new Response('{"event_id":"evt","status":"PENDING"}')); vi.stubGlobal('fetch', f)
  await mem0.getAction('add_memory')!.run({ auth, propsValue: { user_id: 'alice', content: 'Likes tea' } } as never)
  expect(f.mock.calls[0][1]).toMatchObject({ headers: expect.objectContaining({ Authorization: 'Token test-key' }), body: '{"user_id":"alice","messages":[{"role":"user","content":"Likes tea"}]}' })
  await mem0.getAction('search_memories')!.run({ auth, propsValue: { user_id: 'alice', query: 'drink' } } as never)
  expect(f.mock.calls[1][1].body).toBe('{"query":"drink","filters":{"user_id":"alice"}}')
  await expect(mem0.getAction('search_memories')!.run({ auth, propsValue: { user_id: '*', query: 'all' } } as never)).rejects.toThrow('specific user ID')
 })
 it('updates Memberstack custom fields while suppressing unknown auth fields', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"data":{"id":"mem_1","auth":{"email":"a@example.com","token":"private"},"customFields":{"country":"SE"}}}')); vi.stubGlobal('fetch', f)
  const result = await memberstack.getAction('update_custom_fields')!.run({ auth, propsValue: { member_id: 'mem_1', fields: { country: 'SE' } } } as never)
  expect(JSON.stringify(result)).not.toContain('private'); expect(f.mock.calls[0][1]).toMatchObject({ method: 'PATCH', body: '{"customFields":{"country":"SE"}}', headers: expect.objectContaining({ 'X-API-KEY': 'test-key' }) })
 })
 it('rejects unsafe IDs and redirects across all providers', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(mem.getAction('get_note')!.run({ auth, propsValue: { note_id: '..' } } as never)).rejects.toThrow('Invalid note')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => mem.getAction('get_note')!.run({ auth, propsValue: { note_id: uuid } } as never), () => mem0.getAction('search_memories')!.run({ auth, propsValue: { user_id: 'a', query: 'q' } } as never), () => memberstack.getAction('get_member')!.run({ auth, propsValue: { member_id: 'mem_1' } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
