import { afterEach, describe, expect, it, vi } from 'vitest'
import { livesession } from '../../../packages/core/src/integrations/livesession'
import { lob } from '../../../packages/core/src/integrations/lob'
import { loomio } from '../../../packages/core/src/integrations/loomio'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C29', () => {
 it('returns session timing without replay URLs or visitor PII', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"total":1,"page":{"num":0,"size":25},"sessions":[{"id":"s1","session_url":"secret-link","visitor":{"email":"private"},"duration":42}]}')); vi.stubGlobal('fetch', f)
  const result = await livesession.getAction('list_sessions')!.run({ auth, propsValue: { page: 0 } } as never)
  expect(JSON.stringify(result)).not.toMatch(/secret-link|private/); expect(f.mock.calls[0][0]).toBe('https://api.livesession.io/v1/sessions?page=0')
 })
 it('returns letter metadata without preview or address and preserves pagination status', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"data":[{"id":"ltr_1","url":"secret-link","to":{"name":"private"}}],"next_url":"https://secret"}')); vi.stubGlobal('fetch', f)
  const result = await lob.getAction('list_letters')!.run({ auth, propsValue: {} } as never); expect(JSON.stringify(result)).not.toMatch(/secret|private/); expect(result).toMatchObject({ has_more: true }); expect(f.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa('test-key:')}`)
 })
 it('cancels a scheduled Lob letter', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"id":"ltr_1","deleted":true}')); vi.stubGlobal('fetch', f)
  await expect(lob.getAction('cancel_letter')!.run({ auth, propsValue: { letter_id: 'ltr_1' } } as never)).resolves.toEqual({ id: 'ltr_1', deleted: true }); expect(f.mock.calls[0][1].method).toBe('DELETE')
 })
 it('creates Loomio comments as the connected user', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await loomio.getAction('create_comment')!.run({ auth, propsValue: { discussion_id: 123, body: 'Hello' } } as never)
  expect(f).toHaveBeenCalledWith('https://www.loomio.com/api/user0/comments', expect.objectContaining({ method: 'POST', body: '{"discussion_id":123,"body":"Hello","body_format":"md"}', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
 })
 it('rejects unsafe IDs and all 302 responses', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  await expect(lob.getAction('get_letter')!.run({ auth, propsValue: { letter_id: '..' } } as never)).rejects.toThrow('Invalid')
  expect(f).not.toHaveBeenCalled()
  for (const run of [() => livesession.getAction('list_sessions')!.run({ auth, propsValue: {} } as never), () => lob.getAction('get_letter')!.run({ auth, propsValue: { letter_id: 'ltr_1' } } as never), () => loomio.getAction('list_groups')!.run({ auth, propsValue: {} } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(3); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
